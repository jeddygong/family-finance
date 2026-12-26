# 日账 · 家庭版 — 后端服务实现 Prompt（Node.js + TypeScript）

## 0. 项目定位与硬性红线

请在本仓库的 `packages/server` 中实现 **日账 · 家庭版** 的完整后端服务。

- **完全独立项目，禁止接入 591**：严禁引入任何 591 / Addcn 内部系统、内部 SSO、OA、私有 npm 包、私有源、内部网关或公司基础设施。所有依赖仅使用 npm 公共源，面向一台普通 Linux 云服务器自托管部署。
- **严格对齐需求与现有代码**：
  - 业务基线：`个人日常记账产品PRD-V1.0.0.md`（简称 v1）
  - 家庭版与理财增量：`家庭版需求增量-V0.1.md`（F1–F19 已全部按建议默认确认）
  - 现有 monorepo 结构：`pnpm` 工作区（`packages/shared`、`packages/server`、`packages/web`），`Node >= 22`、`pnpm@12.23.0`、`TypeScript 5.x` 严格模式。
- **复用 `@family-finance/shared` 为单一事实来源**：严禁在后端复制粘贴金额换算、家庭时区日期计算、表单校验规则、提示文案、CSV 解析/格式化和理财计算逻辑；一律直接从 `@family-finance/shared` 导入使用。
- **不做范围（严格克制）**：不做多家庭公开注册、个人私账、预算、银行卡/现金多账户余额、转账、多币种、邮件/短信服务、理财自动同步/行情/份额净值/年化图表、第三方埋点。

---

## 1. Monorepo 与前端协同上下文

本仓库是一个 `pnpm` monorepo：
- `packages/shared`（已完成，26 条 Vitest 单测通过）：领域常量、类型、金额分工具、IANA 时区日期工具、Zod Schema、表单与业务校验、账本聚合、CSV 导出与去重导入解析、理财计算引擎与权限判断。
- `packages/server`（**本次实现目标**）：Node.js + TypeScript 后端服务（REST API + 嵌入式 SQLite 持久化 + 生产静态资源托管）。
- `packages/web`（后续阶段）：Vue 3 + Vite + TypeScript + Vue Router + Pinia 移动端优先前端，开发环境通过 Vite 将 `/api` 代理到后端 `http://127.0.0.1:3000`。
  - 主要页面覆盖：首次初始化页、登录页、邀请加入页、重置密码页、今天（首页按日流水与合计）、记一笔／编辑页、月概览页（月合计、支出构成、月历、成员筛选、导出 CSV）、理财总览与产品详情／表单页、家庭与设置页（成员与邀请、分类管理、理财机构管理、CSV 导入、个人资料）。

---

## 2. 后端技术栈与库选型（已拍板）

### 2.1 运行时与核心依赖

| 维度 | 选型 | 版本要求 / 说明 |
| --- | --- | --- |
| 运行时与语言 | Node.js 22 LTS + TypeScript 5.x（ESM） | 继承根 `tsconfig.base.json` 严格类型配置 |
| HTTP 框架 | `fastify` + `fastify-plugin` | 沿用现有 `fastify@^5.2.1`；插件作用域隔离 + 内置 `pino` + 内置 `app.inject()` |
| 数据库引擎与驱动 | SQLite（WAL）+ `better-sqlite3`（+ `@types/better-sqlite3`） | 零外部进程、单文件持久化；测试与无盘试跑直接用 `DATABASE_PATH=:memory:`；同步 API 支持 `BEGIN IMMEDIATE` 事务，避免异步并发事务串扰 |
| ORM 与迁移 | `drizzle-orm` + `drizzle-kit` | 编译期表结构强类型、安全动态条件拼接、SQL 迁移文件化；复杂事务与热备可下探底层 `better-sqlite3` 实例 |
| 参数校验 | `zod@^3.24.2`（与 `@family-finance/shared` 同版本） | 在 `packages/server/package.json` 显式声明（遵循 pnpm 严格依赖隔离）；不引入 `fastify-type-provider-zod`（避开 Zod v3/v4 版本割裂），统一用 `parseOrThrow(schema, input)` 与领域 `FieldError[]` 合流为同一错误结构 |
| 密码哈希 | `argon2`（Argon2id 默认推荐参数） | 本机 Node v22.23.5 的 `node:crypto` 尚未内置 `argon2`，必须引入 `argon2` 包以满足第 9.1 节 Argon2id 要求；封装在 `src/security/password.ts` |
| 随机令牌与摘要 | Node 内置 `node:crypto` | `randomBytes(32)` 生成 256-bit 令牌，`createHash('sha256')` 仅存哈希；零额外依赖 |
| Cookie 与安全头 | `@fastify/cookie`、`@fastify/helmet`（Fastify v5 兼容稳定版） | `HttpOnly` + `SameSite=Lax` + `Path=/` + 生产 `Secure`；有状态 Cookie 会话存 SQLite `sessions` 表 |
| 限流与文件上传 | `@fastify/rate-limit`、`@fastify/multipart`（Fastify v5 兼容稳定版） | 全局基础限流 + 独立 SQLite `login_attempts` 表做登录双维度连续失败锁定；multipart 限制单文件 5MB 用于 CSV 导入 |
| 生产静态托管 | `@fastify/static`（Fastify v5 兼容稳定版） | 生产模式托管 `packages/web/dist` 并做 SPA fallback（非 `/api/*` 返回 `index.html`） |
| 日志脱敏 | Fastify 内置 `pino` | 配置 `redact` 严禁打印 `cookie`、`password`、`passwordHash`、`token` 及账目明细 |
| 开发构建与测试 | `tsx`、`tsup`、`vitest`（复用根仓库） | 开发 `tsx watch`，生产 `tsup` 编出 `dist/index.js`（仅内联 `@family-finance/shared`，`better-sqlite3`、`argon2` 等第三方/原生依赖保持 external）；运行时通过 `import.meta.url` 解析 `drizzle/` 迁移目录以同时兼容 `tsx` 与 `node dist/index.js`；集成测试用 `Vitest + app.inject() + SQLite :memory:` |

### 2.2 pnpm v12 原生模块构建配置

安装 `better-sqlite3` 与 `argon2` 时，必须在根目录 `pnpm-workspace.yaml` 的 `allowBuilds` 中显式放行：

```yaml
allowBuilds:
  esbuild: true
  better-sqlite3: true
  argon2: true
```

---

## 3. 架构设计图

### 3.1 部署与运行拓扑

```mermaid
flowchart TB
    Client["家庭成员浏览器<br/>手机优先 / 桌面居中"] -->|HTTPS| Caddy["Caddy 反向代理<br/>自动 TLS 证书"]
    Caddy -->|HTTP 127.0.0.1:3000| App

    subgraph Container["单容器 Node.js 22 服务（packages/server）"]
        App["Fastify v5 应用"]
        App -->|非 /api/*| Static["@fastify/static<br/>packages/web/dist SPA"]
        App -->|/api/*| API["REST API 模块化单体"]
        API --> Shared["@family-finance/shared<br/>金额 / 时区 / 校验 / CSV / 理财算法"]
        API --> Drizzle["Drizzle ORM + better-sqlite3<br/>WAL / FK=ON / BEGIN IMMEDIATE"]
    end

    Drizzle --> DB[("宿主机持久化目录<br/>data/family-finance.db")]
    Cron["宿主机每日凌晨 Cron<br/>pnpm --filter @family-finance/server backup"] -->|SQLite VACUUM INTO 热备| Backup[("本地 30 天归档<br/>+ 定期异地备份")]
```

### 3.2 后端内部分层与模块依赖

```mermaid
flowchart TB
    Req["HTTP Request"] --> Edge["安全与边缘层<br/>helmet -> cookie -> global rate-limit -> origin/CSRF guard"]
    Edge --> AuthHook["认证与权限 Hook<br/>校验 Session 哈希 + active 状态 + admin/member RBAC"]

    AuthHook --> Routes["路由层 modules/*/routes.ts<br/>Zod 入参解析 -> 调 Service -> 返回 JSON / CSV"]
    Routes --> Services["业务服务层 modules/*/service.ts<br/>事务编排 / 幂等 / 乐观锁 / 权限校验 / 调用 @family-finance/shared"]
    Services --> Repos["仓储层 modules/*/repository.ts<br/>Drizzle 强类型查询与 SQL 聚合"]
    Repos --> SQLite[("SQLite 数据库<br/>11 张表 + 索引")]

    Routes -.-> ErrorHandler["统一错误处理 setErrorHandler<br/>AppError / Zod -> { code, message, fieldErrors }"]
```

### 3.3 并发安全与事务保障时序（以理财变动 / 编辑记录为例）

```mermaid
sequenceDiagram
    participant C as 前端客户端
    participant F as Fastify 路由与安全钩子
    participant S as Domain Service
    participant Sh as @family-finance/shared
    participant DB as SQLite (WAL)

    C->>F: PATCH /api/transactions/:id (Cookie + Origin + version)
    F->>F: 校验 Origin 同源 + 查询 sessions(sha256) + 核验 active
    F->>S: updateTransaction(actor, id, payload)
    S->>DB: BEGIN IMMEDIATE
    S->>DB: 读取 family(timezone) + 目标记录 + 分类
    S->>Sh: canMemberEditTransaction & validateTransactionDraft(today)
    alt 权限不足
        S-->>F: 403 FORBIDDEN
    else 校验失败
        S-->>F: 400 VALIDATION_ERROR (fieldErrors)
    else 版本号不匹配 (UPDATE WHERE version = ? 影响 0 行)
        S-->>F: 409 VERSION_CONFLICT（「这笔刚被修改过，请刷新后再改」）
    else 校验与更新通过
        S->>DB: UPDATE version = version + 1, updated_by = actor.id
        S->>DB: COMMIT
        S-->>F: 200 OK (返回更新后的完整记录)
    end
```

---

## 4. 目录结构规范（`packages/server`）

```text
packages/server/
├─ drizzle.config.ts
├─ package.json
├─ tsconfig.json
├─ vitest.config.ts
├─ drizzle/                     # drizzle-kit 生成的编号 SQL 迁移文件
├─ src/
│  ├─ index.ts                  # 进程启动入口（加载 env、建库迁移、优雅停机）
│  ├─ app.ts                    # buildServer(options) 工厂函数（便于测试注入内存库）
│  ├─ config/
│  │  └─ env.ts                 # Zod 校验环境变量（PORT/HOST/DATABASE_PATH/APP_ORIGIN/COOKIE_SECURE/TRUST_PROXY/NODE_ENV）
│  ├─ db/
│  │  ├─ client.ts              # better-sqlite3 初始化、PRAGMA 设置、BEGIN IMMEDIATE 辅助、迁移执行
│  │  └─ schema.ts              # Drizzle 11 张表定义与复合索引
│  ├─ security/
│  │  ├─ password.ts            # Argon2id hash / verify
│  │  ├─ token.ts               # 256-bit 随机令牌生成与 SHA-256 哈希
│  │  ├─ csrf.ts                # 写请求 Origin / Referer / Sec-Fetch-Site 同源守卫
│  │  └─ auth-hook.ts           # 解析 Cookie 会话，注入 request.authContext，提供 requireAuth / requireAdmin
│  ├─ http/
│  │  ├─ errors.ts              # AppError 分层（Validation/Auth/Forbidden/NotFound/Conflict/RateLimit）
│  │  ├─ error-handler.ts       # Fastify 全局错误处理与标准错误响应
│  │  └─ parse.ts               # Zod safeParse -> ValidationError 转换工具
│  ├─ scripts/
│  │  └─ backup.ts              # SQLite VACUUM INTO 在线一致性热备与 30 天滚动清理脚本
│  └─ modules/
│     ├─ auth/                  # bootstrap、setup、login/logout、login_attempts 限流、invites、password-resets、me
│     ├─ family/                # 家庭信息与时区、成员管理、角色变更、移除成员、个人偏好
│     ├─ categories/            # 预置与自定义收支分类 CRUD
│     ├─ transactions/          # 日常流水 CRUD、5s 撤销恢复、日/月实时汇总、支出构成、月历标记
│     ├─ csv/                   # 8 列 CSV 导出、兼容 v1 7 列原子去重导入
│     └─ holdings/              # 理财机构、理财产品、理财变动（时序校验与实时汇总）、5s 撤销恢复
└─ test/
   ├─ helpers/                  # 创建测试 app、内存库、快捷登录与多角色客户端辅助
   ├─ auth-family.test.ts       # 覆盖 TF1、TF2、TF4、TF9、登录锁定、CSRF、最后管理员保护
   ├─ transactions.test.ts      # 覆盖 T1–T10、T12、T13、T14、T15、TF3、TF5、TF6、TF7
   ├─ csv.test.ts               # 覆盖 T16、TF8（v1 7 列与 8 列导入、去重、原子回滚）
   └─ holdings.test.ts          # 覆盖第 5.6 节 6 步算例与 TF10、TF11、TF12、删除撤销与权限
```

---

## 5. SQLite 数据模型与强约束（`src/db/schema.ts`）

启动数据库时必须执行：
`PRAGMA journal_mode = WAL;`、`PRAGMA foreign_keys = ON;`、`PRAGMA busy_timeout = 5000;`、`PRAGMA synchronous = NORMAL;`。

金额一律使用 `INTEGER` 存整数「分」；日期存 `TEXT`（`YYYY-MM-DD`）；时间字段统一采用文本格式：`transactions.occurred_at` 存家庭时区本地时间 `YYYY-MM-DDTHH:mm:ss`（与 `@family-finance/shared` 的 `isStamp` 和 CSV 导出一致），其余系统时间（`created_at`、`updated_at`、`deleted_at`、`expires_at`、`used_at`、`revoked_at`、`removed_at`、`window_started_at`、`locked_until`）一律存 UTC ISO-8601 `TEXT`（`toISOString()`），直接对齐 `@family-finance/shared` 的 `string | null` 类型且支持字典序时间比较。

共 11 张表：

1. `families`：`id` (PK), `singleton_key` (INTEGER UNIQUE DEFAULT 1 CHECK(singleton_key = 1)，从数据库层锁死单家庭 F1), `name`, `timezone` (默认 `Asia/Shanghai`), `created_at`, `updated_at`。
2. `users`：`id` (PK), `family_id` (FK -> `families.id`), `email` (UNIQUE, 统一小写), `password_hash`, `nickname`, `role` (`admin` | `member`), `status` (`active` | `removed`), `created_at`, `removed_at` (nullable)。加唯一索引 `(family_id, nickname)`。
3. `user_preferences`：`user_id` (PK, FK -> `users.id`), `last_expense_category_id` (nullable, FK -> `categories.id` ON DELETE SET NULL), `last_income_category_id` (nullable, FK -> `categories.id` ON DELETE SET NULL), `last_institution_id` (nullable, FK -> `institutions.id` ON DELETE SET NULL)。
4. `sessions`：`id` (PK), `user_id` (FK -> `users.id`), `token_hash` (UNIQUE), `expires_at`, `created_at`。索引 `(user_id)`、`(expires_at)`。
5. `action_tokens`：`id` (PK), `family_id` (FK), `type` (`invite` | `reset_password`), `target_user_id` (nullable, FK -> `users.id`), `token_hash` (UNIQUE), `expires_at`, `used_at` (nullable), `revoked_at` (nullable), `created_by` (FK -> `users.id`), `created_at`。
6. `login_attempts`：`key` (PK，格式 `ip:<ip>` 或 `email:<lowerEmail>`), `fail_count` (INTEGER), `window_started_at`, `locked_until` (nullable), `updated_at`。
7. `categories`：`id` (PK), `family_id` (FK), `type` (`expense` | `income`), `name`, `is_preset` (INTEGER 0/1), `disabled` (INTEGER 0/1), `sort` (INTEGER)。唯一索引 `(family_id, type, name)`。
8. `transactions`：`id` (PK，支持前端 UUID 幂等), `family_id` (FK), `type` (`expense` | `income`), `amount_cents` (INTEGER), `category_id` (FK -> `categories.id`), `occurred_on`, `occurred_at`, `note`, `created_by` (FK -> `users.id`), `updated_by` (FK -> `users.id`), `version` (INTEGER DEFAULT 1), `deleted_at` (nullable), `created_at`, `updated_at`。核心索引 `(family_id, occurred_on)`、`(family_id, created_by, occurred_on)`。
9. `institutions`：`id` (PK), `family_id` (FK), `name`, `is_preset` (INTEGER 0/1), `sort` (INTEGER)。唯一索引 `(family_id, name)`。
10. `holdings`：`id` (PK), `family_id` (FK), `name`, `institution_id` (FK -> `institutions.id`), `type` (`demand` | `fixed` | `fund`), `owner_user_id` (FK -> `users.id`), `first_bought_on`, `maturity_on` (nullable), `note`, `created_by` (FK), `updated_by` (FK), `version` (INTEGER DEFAULT 1), `deleted_at` (nullable), `created_at`, `updated_at`。索引 `(family_id, institution_id)`。
11. `holding_events`：`id` (PK，支持前端 UUID 幂等), `holding_id` (FK -> `holdings.id`), `type` (`buy_initial` | `buy_more` | `redeem_part` | `redeem_all` | `valuation`), `amount_cents` (INTEGER), `occurred_on`, `seq` (INTEGER), `created_by` (FK -> `users.id`), `version` (INTEGER DEFAULT 1), `deleted_at` (nullable), `created_at`, `updated_at`。核心索引 `(holding_id, occurred_on, seq)`。

> **不落库原则**：绝不在库中存储日合计、月合计、支出分类百分比、理财当前市值、累计买入、累计赎回、累计收益和持有/结清状态；全部基于未软删除明细通过 SQL 或 `@family-finance/shared` 实时计算。

---

## 6. 统一错误协议与安全守则

### 6.1 错误响应格式

所有非 2xx 响应统一返回 JSON：

```json
{
  "code": "VALIDATION_ERROR | UNAUTHORIZED | FORBIDDEN | NOT_FOUND | VERSION_CONFLICT | RATE_LIMITED | INTERNAL_ERROR",
  "message": "面向用户的中文提示（严格使用 @family-finance/shared 中 MESSAGES 定义）",
  "fieldErrors": [{ "field": "amount", "message": "请输入金额" }]
}
```

### 6.2 关键业务与安全规则（必须逐条落地）

1. **会话与鉴权**：
   - Cookie 名默认 `family_finance_session`，`httpOnly: true`、`sameSite: 'lax'`、`path: '/'`、`maxAge: 30 * 86400`，生产环境 `secure: true`。
   - 每次请求验证 `sessions.token_hash` 未过期且关联 `users.status === 'active'`；不信任客户端传来的 `userId`、`role`、`familyId`。
2. **CSRF 同源校验**：
   - 对所有 `POST / PUT / PATCH / DELETE` 请求检查 `Origin`（缺失时回退检查 `Referer`）必须严格等于 `APP_ORIGIN`（开发环境允许 `http://localhost:5173` / `http://127.0.0.1:5173` 及配置值，集成测试可通过选项控制或传入合法 `Origin`）；若 `Origin` 与 `Referer` 均缺失，仅当 `Sec-Fetch-Site === 'same-origin'` 时放行，否则返回 `403`。
   - `@fastify/helmet` 与 `@fastify/static` 协同：启用 Helmet 安全头时需配置合理的 `contentSecurityPolicy`（如允许 `'self'` 脚本及必要样式），确保生产环境托管 `packages/web/dist` 不被 CSP 误拦；`@fastify/static` 的 SPA fallback 仅对非 `/api/*` 的 `GET/HEAD` 请求生效，未命中的 `/api/*` 路由必须严格返回 JSON `404`。
3. **登录双维度防爆破（4.2 节）**：
   - 同一 IP 或同一归一化邮箱在 10 分钟窗口内连续失败 5 次，锁定 15 分钟，返回 `429` 与 `MESSAGES.loginRateLimited`；登录成功清除邮箱与 IP 的连续失败计数。
   - 邮箱不存在、账号已移出、密码错误一律返回 `401` 与 `MESSAGES.invalidCredentials`。
   - 生产环境部署在 Caddy 反向代理后时通过 `TRUST_PROXY=true` 开启 Fastify `trustProxy`（本地直连默认 `false`），确保 `request.ip` 取到真实客户端 IP 而非 `127.0.0.1`。
4. **幂等性（TF6）**：
   - `POST /api/transactions` 与 `POST /api/holdings/:id/events` 支持客户端传入 UUID `id`。若同一 `familyId` + 同一 `createdBy` 下已存在该未删除记录，幂等返回 `200` 与已有记录；若归属冲突则返回 `409`。
5. **乐观锁（F7、TF5）**：
   - `PATCH` 修改 `transaction` / `holding` / `holding_event` 必须携带当前 `version`，SQL 执行 `WHERE id = ? AND version = ? AND deleted_at IS NULL`，更新 `version = version + 1`；若记录存在但版本不匹配返回 `409` 与 `MESSAGES.versionConflict`。
6. **软删除与 5 秒撤销**：
   - 删除仅写入 `deleted_at`；`POST .../:id/restore` 在 15 秒服务端宽限窗口内允许恢复（兼容 5 秒前端撤销条与弱网延迟）。
   - 超过 15 秒宽限期的软删除记录视作永久失效：在校验自定义分类 / 理财机构是否「未被使用」时，仅统计 `deleted_at IS NULL` 及仍在 15 秒宽限期内的记录；管理员删除未使用的自定义分类或机构时，在 `BEGIN IMMEDIATE` 事务内先物理清理已过宽限期的关联软删除行，再执行删除，确保外键约束不误拦。
   - 删除理财产品时仅标记 `holdings.deleted_at`，保留其 `holding_events` 行，恢复产品时自动恢复全部明细；恢复单条 `holding_event` 时必须在 `BEGIN IMMEDIATE` 内重验变动序列，防止破坏非负市值或全部赎回最晚约束。
7. **最后一名管理员保护（3.1、3.3 节）**：
   - 在 `BEGIN IMMEDIATE` 事务内校验 `active` 管理员数量，禁止降级或移除最后一名在职管理员。

---

## 7. 完整 REST API 契约

### 7.1 系统与认证（`modules/auth`）
- `GET /api/health`：健康检查，返回 `{ ok, timezone, today }`。
- `GET /api/bootstrap`：返回 `{ initialized, user, family, today }`（未初始化时 `initialized: false`）。
- `POST /api/setup`：空库首次初始化（单事务创建家庭、14 预置分类、3 预置理财机构、管理员、个人偏好、登录会话）；已初始化时拒绝（`409`）。
- `POST /api/auth/login`：邮箱密码登录，双维度防爆破，写 Cookie。
- `POST /api/auth/logout`：删除当前会话并清除 Cookie。
- `GET /api/auth/invites/:token`：校验 7 天邀请链接有效性并返回家庭名称。
- `POST /api/auth/invites/:token/accept`：单事务原子消费邀请链接（防并发重用），创建 `member` 账号与偏好并自动登录。
- `GET /api/auth/password-resets/:token`：校验 24 小时重置密码链接有效性。
- `POST /api/auth/password-resets/:token/confirm`：设置新密码、消费令牌、清空目标成员全部会话。
- `PATCH /api/me/profile`：修改本人昵称（同家庭唯一，1–12 字）。
- `POST /api/me/password`：校验原密码后改密，清空除当前会话外的其他设备会话。

### 7.2 家庭与成员（`modules/family`）
- `GET /api/family`：返回家庭信息、全体成员列表（含 `status`）、本人 `preferences`。
- `PATCH /api/family`（仅管理员）：修改家庭名称与 IANA 时区。
- `GET /api/family/invites` / `POST /api/family/invites` / `DELETE /api/family/invites/:id`（仅管理员）：查看未用邀请、生成 7 天一次性邀请链接（仅创建时返回明文 token）、作废邀请。
- `POST /api/family/members/:id/reset-password-link`（仅管理员）：为在职成员生成 24 小时一次性重置密码链接。
- `PATCH /api/family/members/:id/role`（仅管理员）：切换 `admin` / `member`（保护最后管理员）。
- `DELETE /api/family/members/:id`（仅管理员）：软移除成员、销毁全部会话、作废未用重置令牌，保留历史记录。

### 7.3 收支分类（`modules/categories`）
- `GET /api/categories`：返回全部分类（含 `isUsed` 标记）。
- `POST /api/categories`（仅管理员）：新增自定义分类（调用 `validateCategoryName`）。
- `PATCH /api/categories/:id`（仅管理员）：停用／启用自定义分类（预置分类禁止修改）。
- `DELETE /api/categories/:id`（仅管理员）：删除未被任何记录引用的自定义分类。

### 7.4 日常收支与月概览（`modules/transactions`）
- `GET /api/transactions/day?date=YYYY-MM-DD&memberId=`：返回 `{ date, today, totals, items }`（含记账人昵称与在职状态、`canEdit`；按 `occurredAt DESC, createdAt DESC, id DESC` 排序）。
- `GET /api/transactions/month?month=YYYY-MM&memberId=`：返回 `{ month, today, totals, expenseBreakdown, activeDates }`（百分比按 `@family-finance/shared` 规则四舍五入，不强行凑 100%）。
- `POST /api/transactions`：新增收支（按家庭时区 `today` 校验；支持 UUID 幂等；成功后更新当前成员对应类型的 `lastExpenseCategoryId` / `lastIncomeCategoryId`）。
- `PATCH /api/transactions/:id`：编辑收支（权限 + 乐观锁 `version`；编辑时允许保留原已停用分类；改日期时保留原 `occurredAt` 时分秒）。
- `DELETE /api/transactions/:id`：软删除（管理员或创建人）。
- `POST /api/transactions/:id/restore`：宽限期内撤销删除。

### 7.5 CSV 导出与导入（`modules/csv`）
- `GET /api/transactions/export.csv`：全体在职成员可用；导出全家未删除记录，调用 `formatFamilyTransactionsCsv` 与 `buildFamilyCsvFilename`（UTF-8 BOM、8 列含「记账人」）。
- `POST /api/transactions/import/csv`（仅管理员）：接收 multipart 上传文件（上限 5MB）或 CSV 文本；读取库中全部交易编号（含已软删除）传入 `validateAndParseImportCsv`；任一行不合法则整批返回 `400` 与前 20 条错误；全部通过则单事务自动补建缺失的 1–8 字自定义分类、匹配记账人（不匹配则归导入管理员）并批量入库，返回 `{ importedCount, skippedDuplicateCount }`。

### 7.6 理财机构、产品与变动（`modules/holdings`）
- `GET /api/institutions`：返回机构列表（含 `inUse`）。
- `POST /api/institutions` / `PATCH /api/institutions/:id` / `DELETE /api/institutions/:id`（仅管理员）：新增、改名（含预置机构）、删除无产品引用的机构。
- `GET /api/holdings`：基于家庭 `today` 实时计算所有产品摘要，返回 `{ today, totals, attention: { maturingOrOverdue, staleValuation }, groups, settled }`。
- `GET /api/holdings/:id`：产品详情 + 实时摘要 + 按时间新到旧的变动列表（含记录人昵称与状态、`canEdit`）。
- `POST /api/holdings`：单事务创建产品 + `buy_initial`（`seq=1`）+ 可选今日 `valuation`（`seq=2`），并更新本人 `lastInstitutionId`；调用 `validateHoldingDraft`。
- `PATCH /api/holdings/:id`：编辑产品信息（`canMemberEditHolding` + 乐观锁 `version`；校验定期类到期日晚于 `firstBoughtOn`）。
- `DELETE /api/holdings/:id` / `POST /api/holdings/:id/restore`：软删除与撤销恢复产品。
- `POST /api/holdings/:id/events`：新增 `buy_more | redeem_part | redeem_all | valuation`（支持 UUID 幂等；`BEGIN IMMEDIATE` 内调用 `validateNewHoldingEvent` 校验，自动分配 `seq`）。
- `PATCH /api/holdings/:id/events/:eventId`：修改变动日期与金额（乐观锁 + `BEGIN IMMEDIATE` 内调用 `validateEditHoldingEvent`；若改 `buy_initial` 同步更新 `holdings.first_bought_on` 并校验到期日）。
- `DELETE /api/holdings/:id/events/:eventId` / `POST /api/holdings/:id/events/:eventId/restore`：软删除变动（禁止删 `buy_initial`，删 `redeem_all` 自动回到持有中）与撤销恢复（恢复时重验序列一致性）。

---

## 8. 实施步骤与强制验收标准

请按以下顺序分步实现，不要跳过验证：

1. **依赖与配置**：更新 `pnpm-workspace.yaml` 与 `packages/server/package.json`（含显式 `zod@^3.24.2`），配置 `env.ts`、`drizzle.config.ts`、`vitest.config.ts` 与 `tsup.config.ts`（确保仅 bundle `@family-finance/shared`，原生模块与外部依赖保持 external，并保证迁移目录 `drizzle/` 在生产 `dist/` 运行时可被正确定位；支持 `DATABASE_PATH=:memory:` 或本地文件自动迁移，零外部数据库安装成本；若构建 Alpine Docker 镜像需安装 `python3`/`make`/`g++` 以编译原生模块）。
2. **数据库与安全基座**：完成 `db/schema.ts`、生成初始 SQL 迁移、实现 `db/client.ts`、`security/*`、`http/*` 与 `app.ts`。
3. **核心模块逐一落地**：按 `auth` → `family` → `categories` → `transactions` → `csv` → `holdings` 顺序实现路由、服务与仓储。
4. **在线热备脚本**：实现 `src/scripts/backup.ts`（`VACUUM INTO` + 30 天滚动清理）并在 `packages/server/package.json` 暴露 `backup` 脚本。
5. **完整集成测试（`Vitest + app.inject() + SQLite :memory:`）**：
   - `auth-family.test.ts`：覆盖 `TF1`（防重入初始化）、`TF2`（邀请单次有效）、`TF4`（默认偏好按人独立）、`TF9`（重置密码清会话、移除成员清会话但保留账目与合计）、登录 5 次失败锁定 15 分钟、CSRF 拦截、最后管理员不可降级/移除。
   - `transactions.test.ts`：覆盖 `T1–T10`、`T12–T15`、`TF3`（普通成员直调他人记录改删返回 403）、`TF5`（并发编辑 409 冲突）、`TF6`（客户端 UUID 幂等防重复）、`TF7`（按成员筛选日/月合计与构成）。
   - `csv.test.ts`：覆盖 `T16`（8 列 UTF-8 BOM 导出）与 `TF8`（v1 7 列重复导入去重、错行整批回滚、自动补建自定义分类）。
   - `holdings.test.ts`：覆盖第 5.6 节全部 6 步算例与 `TF10`（超额部分赎回拦截、全部赎回结清、删除与撤销恢复）、`TF11`（理财操作前后日常收支日/月合计一分不变）、`TF12`（30 天到期/未更新提醒与普通成员 403 权限）。
6. **最终门禁**：在仓库根目录执行 `pnpm typecheck && pnpm test && pnpm build`，必须全部通过且零报错。
