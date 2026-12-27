# Family Finance（日账 · 家庭版）

> 轻量级、可私有化自托管的家庭日常记账与理财持仓管理系统。  
> 基于 **Vue 3 + Element Plus + Fastify + SQLite + TypeScript** 的 pnpm Monorepo 全栈架构，零外部数据库依赖、零外部 CDN 请求、开箱即用。

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)
![pnpm](https://img.shields.io/badge/pnpm-monorepo-F69220.svg)
![Vue](https://img.shields.io/badge/Vue-3.5-42b883.svg)
![Element Plus](https://img.shields.io/badge/Element%20Plus-2.14-409eff.svg)
![Fastify](https://img.shields.io/badge/Fastify-5-000000.svg)
![SQLite](https://img.shields.io/badge/SQLite-WAL-003B57.svg)

---

## 在线演示

打开 [公开 Demo](https://jeddygong.github.io/family-finance/) 即可体验收支、月报与持仓。样例为虚构数据，试玩记账只保留在当前页面，刷新后恢复样例。

本地预览可运行 `pnpm --filter @family-finance/web dev --mode demo`，然后打开终端显示的 `/family-finance/` 地址。GitHub Actions 发布 Demo 静态产物，生产部署工作流保留手动触发。

## 核心特性

- **日常收支记账**：支持按家庭统一时区归属「今天」、日/月收支汇总、分类占比环形图、月历打点、成员维度筛选、弹窗快捷记一笔 /「再记一笔」以及 5 秒软删除撤销条。
- **家庭协作与权限**：支持管理员首次初始化、7 天一次性邀请链接加入、普通成员 / 管理员角色划分、24 小时一次性重置密码链接、成员移出后历史账目完整保留。
- **理财持仓追踪**：支持按机构/平台管理在持与已结清产品，记录买入/加仓/更新市值/部分或全部赎回变动，实时计算当前市值与累计收益（遵循国内红涨绿跌与显式 `+/-` 符号约定），内置 30 天到期与久未更新提醒。
- **安全与可靠**：Argon2id 密码哈希、HttpOnly Cookie 会话、CSRF 源站校验、登录失败限流锁定、UUID 幂等防重复提交、乐观锁版本冲突检测（HTTP 409）。
- **CSV 迁移与热备份**：支持 UTF-8（含/不含 BOM）7 列与 8 列 CSV 导入（原子校验、按记录编号自动去重）与一键导出，内置 SQLite `VACUUM INTO` 在线热备与 30 天自动清理脚本。
- **PC + H5 双端响应式**：桌面端高密度工作台与移动端单列流自适应切换；字体、图标与组件库全部本地打包，兼容严格 CSP。

---

## 技术栈

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| Monorepo | `pnpm` Workspace + `TypeScript 5.8` | 统一收拢至 `packages/` 下管理 |
| 领域共享层 | `@family-finance/shared` + `Zod` | 单一事实来源：金额分换算、时区日期、校验规则、CSV 解析、理财算法、统一文案 |
| 后端服务 | `Fastify 5` + `Drizzle ORM` + `better-sqlite3` | 单体模块化分层架构，WAL 模式 SQLite，生产环境兼作前端静态托管 |
| 前端应用 | `Vue 3` + `Vite 6` + `Pinia` + `Vue Router` + `Element Plus` | `Sovereign Ledger` 定制主题、`lucide-vue-next` 图标、自托管等宽金融字体 |
| 自动化测试 | `Vitest` | 覆盖共享领域逻辑、后端 HTTP 全链路集成测试（`:memory:` SQLite）与前端核心状态机 |

---

## 项目结构

```text
.
├─ packages/
│  ├─ shared/          # @family-finance/shared：前后端共享领域逻辑、类型与校验
│  ├─ server/          # @family-finance/server：Fastify API 服务、Drizzle 迁移与 SQLite 热备脚本
│  └─ web/             # @family-finance/web：Vue 3 + Element Plus 响应式前端应用
├─ CONTRIBUTING.md     # 贡献指南
├─ LICENSE             # MIT 开源协议
├─ package.json
└─ pnpm-workspace.yaml
```

---

## 快速开始

### 1. 环境准备

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10`（推荐使用 `corepack enable` 启用 `packageManager` 声明的版本）

### 2. 安装依赖

```bash
git clone https://github.com/jeddygong/family-finance.git
cd family-finance
pnpm install
```

### 3. 配置环境变量（可选）

开发环境下可直接复制示例配置（不复制也会使用内置默认值并自动初始化 `./data/family-finance.db`）：

```bash
cp packages/server/.env.example packages/server/.env
```

常用环境变量说明：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `NODE_ENV` | `development` | 运行环境（`development` / `production` / `test`） |
| `HOST` | `127.0.0.1` | 后端监听地址（局域网/容器部署可设为 `0.0.0.0`） |
| `PORT` | `3000` | 后端监听端口 |
| `DATABASE_PATH` | `./data/family-finance.db` | SQLite 数据库文件路径（启动时自动执行迁移） |
| `APP_ORIGIN` | `http://localhost:5173` | 允许的前端来源（用于 CSRF Origin 校验） |
| `COOKIE_NAME` | `family_finance_session` | 会话 Cookie 名称 |
| `COOKIE_SECURE` | `false` | 生产环境 HTTPS 部署建议设为 `true` |
| `TRUST_PROXY` | `false` | 位于 Nginx / Caddy 等反向代理后设为 `true` |
| `LOG_LEVEL` | `info` | 日志级别 |

### 4. 启动本地开发

分别在两个终端运行后端与前端：

```bash
# 终端 1：启动后端 API（http://127.0.0.1:3000）
pnpm dev:server

# 终端 2：启动前端开发服务（http://localhost:5173，自动代理 /api）
pnpm dev:web
```

浏览器访问 `http://localhost:5173`，首次进入会自动引导至 `/setup` 创建家庭与管理员账号。

---

## 生产构建与部署

### 方式一：Docker Compose + Cloudflare Tunnel（推荐）

公开 Demo 由 [Pages](./.github/workflows/pages.yml) 在推送到 `main` 后自动更新。[CI](./.github/workflows/ci.yml) 运行测试、构建临时镜像并演练回滚。家庭正式版需要仓库所有者[手动申请发布](./.github/workflows/deploy.yml)，服务器按提交自行构建。工作流不发布镜像。

1. **在服务器上准备持久化目录（容器以 `UID 1000` 运行，务必调整目录属主）**：

```bash
install -d -m 700 /opt/family-finance /var/lib/family-finance
install -d -m 700 -o 1000 -g 1000 /var/lib/family-finance/data /var/lib/family-finance/backups
```

2. **在服务器配置私密 `.env`（不提交至 Git）**：

```bash
install -m 600 .env.example /opt/family-finance/.env
install -m 600 docker-compose.yml /opt/family-finance/docker-compose.yml
```

编辑 `/opt/family-finance/.env`，填入你自己的访问域名 `APP_ORIGIN` 与 Cloudflare Zero Trust Tunnel 的 `CLOUDFLARE_TUNNEL_TOKEN`（Tunnel Public Hostname 指向 `http://app:3000`）。

3. **仅首次安装时**，从服务器上的仓库根目录构建镜像。在本机通过 SSH 端口转发完成初始化后再启动专属 Tunnel，避免公开初始化页面。已有部署请保留原来的 Compose、`.env` 和数据目录。

```bash
git archive HEAD | docker build -t family-finance:local -
cd /opt/family-finance
docker compose up -d --no-build --no-deps app
# 完成初始化后
docker compose up -d --no-build cloudflared
```

4. 按[家庭版发布与恢复指南](./ops/README.md)安装服务器端发布程序。等目标提交的 CI 通过，再打开 **Actions → Request production release → Run workflow**，选择 `main` 并输入 `DEPLOY`。GitHub 仅确认请求，最终结果以服务器日志为准。

### 方式二：Node.js 直接部署

生产模式下，Fastify 后端可直接静态托管 `packages/web/dist`，单进程即可对外提供完整服务：

```bash
# 1. 全量类型检查、测试与构建
pnpm typecheck && pnpm test && pnpm build

# 2. 启动生产服务（建议在 packages/server/.env 中配置 NODE_ENV=production 与 APP_ORIGIN）
pnpm --filter @family-finance/server start
```

### 数据库热备份

项目内置基于 SQLite `VACUUM INTO` 的在线热备脚本（自动按时间戳归档并清理 30 天前旧备份），可配合宿主机 `cron` 每日凌晨自动执行：

```bash
pnpm --filter @family-finance/server backup
```

---

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `pnpm dev:server` | 启动后端开发服务（`tsx watch`） |
| `pnpm dev:web` | 启动前端开发服务（`vite`） |
| `pnpm typecheck` | 全仓 TypeScript / `vue-tsc` 类型检查 |
| `pnpm test` | 运行 `shared`、`server`、`web` 全部 Vitest 测试 |
| `pnpm build` | 构建后端 `dist/index.js` 与前端 `dist/` 静态产物 |
| `pnpm --filter @family-finance/server backup` | 执行 SQLite 在线热备份 |

---

## 相关文档

- [参与贡献指南（CONTRIBUTING.md）](./CONTRIBUTING.md)

---

## License

本项目基于 [MIT License](./LICENSE) 开源。
