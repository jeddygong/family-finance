# 日账 · 家庭版 — 前端应用实现规范（Vue 3 + Vite + TypeScript）

## 0. 项目定位与硬性红线

请在本仓库的 `packages/web` 中实现 **日账 · 家庭版** 的完整前端应用。

- **完全独立项目，禁止接入 591**：严禁引入任何 591 / Addcn 内部系统、内部埋点、私有 npm 包或公司 UI 库。所有依赖仅使用 npm 公共源。
- **严格对齐需求、后端契约与设计稿**：
  - 业务基线：`个人日常记账产品PRD-V1.0.0.md`（v1）
  - 家庭版与理财增量：`家庭版需求增量-V0.1.md`（F1–F19）
  - 后端接口与错误契约：`backend.md`
  - 视觉设计系统：Stitch 设计稿「Web Personal Finance Manager」（设计体系 `Sovereign Ledger`，覆盖 PC 1280px 与 H5 390px 双端视图）
  - 现有 monorepo 环境：`pnpm` 工作区、`Node >= 22`、`TypeScript 5.x` 严格模式。
- **复用 `@family-finance/shared` 为单一事实来源**：
  - 严禁在前端重新实现金额分转换/格式化、家庭时区日期计算、表单校验规则、提示文案（`MESSAGES`）、CSV 解析提示、理财计算或权限判断逻辑；一律直接从 `@family-finance/shared` 导入使用。
  - 涉及「今天」的基准日期，一律以服务端接口（`/api/bootstrap`、`/api/transactions/day`、`/api/holdings` 等）返回的家庭时区 `today` 为准，禁止直接信任浏览器本地 `new Date()` 作为账务当日。
- **不做范围（严格克制，设计稿裁剪红线）**：
  - 不做服务端渲染（SSR）、离线本地数据库（IndexedDB/LocalStorage 存账本）、多币种切换、重型图表库、第三方埋点、独立原生壳打包。
  - **对 Stitch 设计稿的范围裁剪**：仅复用其视觉语言、色彩/排版令牌、响应式栅格和组件质感；**严格剔除**设计稿中超出 PRD 边界的功能，包括**预算进度模块、理财收益折线/年化图表、行情净值、将理财与收支混算为家庭总资产/净资产**。

---

## 1. 技术栈选型与工程定位

| 维度 | 选型 | 说明 |
| --- | --- | --- |
| 核心框架 | `vue@^3.5.13`（`<script setup lang="ts">`） | 组合式 API + 严格 TypeScript 类型推导 |
| 路由 | `vue-router@^4.5.0`（HTML5 History 模式） | 配合生产环境 Fastify `@fastify/static` SPA fallback |
| 状态管理 | `pinia@^3.0.1` | 管理全局会话、家庭上下文、基础字典（分类/机构/成员）、全局弹窗（记一笔/新增理财）、全局消息与 5 秒撤销条 |
| UI 组件库 | `element-plus@^2.14.10`（含 `zh-cn` 中文语言包） | 全面覆盖表单、输入/下拉/日期与月份选择器、弹窗（`ElDialog`）、数据表格（`ElTable`）、分段控件（`ElSegmented`）、标签/开关/进度条、拖拽上传（`ElUpload`）及 `ElMessage` / `ElMessageBox`，按 Stitch `Sovereign Ledger` 定制 `--el-*` 主题变量 |
| 构建与类型检查 | `vite@^6.2.2` + `vue-tsc@^2.2.8` | 开发期通过 `/api` 代理至 `http://127.0.0.1:3000`；构建产物输出 `packages/web/dist` |
| 领域共享层 | `@family-finance/shared`（`workspace:*`） | 复用类型、Zod 校验、金额/日期工具、统一文案 `MESSAGES` |
| 字体方案（本地自托管） | `@fontsource-variable/hanken-grotesk` + `@fontsource-variable/jetbrains-mono` + 系统中文黑体回退 | 100% 还原 Stitch `Sovereign Ledger` 英数排版；随 Vite 打包进本地 `dist/assets`，零外链 CDN、国内秒开、兼容后端严格 CSP（`font-src 'self'`）；**严禁引入体积数 MB 的第三方中文字体包** |
| 图标方案 | `lucide-vue-next` | 纯 Vue SVG 组件、极致 Tree-Shaking（~6–10 KB gzip）、统一 `1.75px` 线性描边完美契合 Swiss Modernism 视觉；无外链字体请求与 FOUT 闪屏问题 |
| 样式方案 | Element Plus CSS 变量主题定制（`element-theme.css`）+ 原生 CSS Variables（Design Tokens）+ Scoped CSS | 统一组件交互规范与可访问性，同时按 8pt 网格精准落地 `Sovereign Ledger` 视觉令牌与双端响应式断点 |
| 测试方案 | `vitest` + `@vue/test-utils`（按需） | 重点覆盖 HTTP 客户端错误处理、路由守卫状态机、核心 Store（撤销条/幂等提交） |

---

## 2. 架构设计图

### 2.1 应用启动与全局路由守卫状态机

```mermaid
flowchart TD
    Start["应用启动 / 路由跳转"] --> Boot{"authStore.bootstrapped?"}
    Boot -- 否 --> CallBoot["GET /api/bootstrap"]
    CallBoot --> IsInit{"initialized === true?"}
    Boot -- 是 --> IsInit

    IsInit -- 否 --> CheckSetup{"目标路由 === /setup?"}
    CheckSetup -- 是 --> Allow["放行渲染"]
    CheckSetup -- 否 --> GoSetup["重定向 /setup"]

    IsInit -- 是 --> CheckPublic{"目标为 /invite/:token 或 /reset-password/:token?"}
    CheckPublic -- 是 --> Allow
    CheckPublic -- 否 --> HasUser{"已登录 (user !== null)?"}

    HasUser -- 否 --> CheckLogin{"目标路由 === /login?"}
    CheckLogin -- 是 --> Allow
    CheckLogin -- 否 --> GoLogin["重定向 /login?redirect=..."]

    HasUser -- 是 --> CheckAuthPages{"目标为 /login 或 /setup?"}
    CheckAuthPages -- 是 --> GoHome["重定向 /"]
    CheckAuthPages -- 否 --> Allow
```

### 2.2 前端内部分层与数据流

```mermaid
flowchart TB
    Views["页面视图 views/*<br/>PC/H5 响应式页面组装 / 交互事件 / 表单绑定"] --> Components["通用与业务组件 components/*<br/>Element Plus 组件 / AppShell / Modals / UndoToast / AmountText / DonutChart"]
    Views --> Stores["Pinia Stores stores/*<br/>auth / dictionary / modals / ui / undo"]
    Views --> Shared["@family-finance/shared<br/>Draft 预校验 / 金额格式化 / MESSAGES"]

    Stores --> Api["API 客户端层 api/*<br/>fetch 封装 + credentials:include + ApiError 解析"]
    Views --> Api
    Api -->|Vite Proxy / 同源| Server["Fastify 后端 /api/*"]
```

---

## 3. 目录结构规范（`packages/web/src`）

```text
packages/web/
├─ index.html                   # 移动端 viewport（viewport-fit=cover）、title「日账 · 家庭版」（禁止引入 Google Fonts 等外部 CDN）
├─ vite.config.ts               # /api 代理至 127.0.0.1:3000
├─ tsconfig.json
├─ package.json                 # 含 element-plus、@fontsource-variable/hanken-grotesk、@fontsource-variable/jetbrains-mono、lucide-vue-next
└─ src/
   ├─ main.ts                   # 挂载 Pinia、Router、ElementPlus（zh-cn），按顺序导入 fonts.css -> element-plus/dist/index.css -> tokens.css -> element-theme.css -> base.css
   ├─ App.vue                   # 全局 ElConfigProvider + AppShell + TransactionModal + HoldingCreateModal + UndoToast
   ├─ styles/
   │  ├─ fonts.css              # 导入 @fontsource-variable/hanken-grotesk 与 @fontsource-variable/jetbrains-mono
   │  ├─ tokens.css             # Sovereign Ledger 色彩、字体栈、字号阶梯、圆角、间距、Level 0–3 阴影与安全区变量
   │  ├─ element-theme.css      # Element Plus --el-* 令牌覆盖（对齐冰蓝画布、皇家蓝主色、圆角卡片、弹窗与高密度表格）
   │  └─ base.css               # 重置样式、tabular-nums 数字对齐、响应式可见性与间距体系
   ├─ api/
   │  ├─ client.ts              # 统一 request<T>() 封装、ApiError 类、401/409 全局拦截逻辑
   │  ├─ auth.ts                # bootstrap、setup、login、logout、invites、password-resets、me
   │  ├─ family.ts              # 家庭信息、成员管理、邀请、重置密码链接
   │  ├─ categories.ts          # 收支分类 CRUD
   │  ├─ transactions.ts        # 日流水、月概览、记一笔/编辑/删除/恢复
   │  ├─ csv.ts                 # CSV 导出下载 URL、导入上传（FormData / 文本）
   │  └─ holdings.ts            # 机构管理、理财产品、理财变动 CRUD 与恢复
   ├─ stores/
   │  ├─ auth.ts                # initialized、user、family、today、preferences；bootstrap/login/logout/refresh
   │  ├─ dictionary.ts          # 家庭成员映射、收支分类、理财机构缓存与按需刷新
   │  ├─ modals.ts              # 全局弹窗状态：记一笔/编辑记账（TransactionModal）与新增理财（HoldingCreateModal）及刷新信号
   │  ├─ ui.ts                  # 全局反馈封装：基于 ElMessage 轻提示与 ElMessageBox.confirm 二次确认弹窗
   │  └─ undo.ts                # 全局 5 秒撤销条状态（倒计时、执行 restore 回调、防重复点击）
   ├─ router/
   │  └─ index.ts               # 路由表与全局 beforeEach 守卫
   ├─ components/
   │  ├─ layout/
   │  │  ├─ AppShell.vue        # 响应式容器壳：PC 端左侧导航 + 顶栏 + 主工作区；H5 端单列流 + 底部 TabBar
   │  │  ├─ DesktopSidebar.vue  # PC 端（>= 1024px）基于 ElMenu 的侧边导航 + 家庭名 + 快捷入口
   │  │  ├─ TopHeader.vue       # PC 端顶部通栏（家庭切换标签、快捷「记一笔」主按钮、个人头像）
   │  │  └─ BottomTabBar.vue    # H5/平板端（< 1024px）底部主导航 + 中央悬浮「记一笔」弹窗触发键
   │  ├─ modals/
   │  │  ├─ TransactionModal.vue   # 全局「记一笔 / 编辑记录」ElDialog 弹窗（支持再记一笔、UUID 幂等、乐观锁冲突处理）
   │  │  └─ HoldingCreateModal.vue # 全局「新增理财产品」ElDialog 弹窗（支持同步录入初始市值与上次机构记忆）
   │  ├─ common/
   │  │  ├─ UndoToast.vue       # 全局 5 秒底部悬浮撤销提示条
   │  │  ├─ FieldErrors.vue     # 基于 ElAlert 的字段级错误展示（对齐 backend.md fieldErrors）
   │  │  ├─ DonutChart.vue      # 轻量级 SVG 环形占比图（用于总览与月度支出构成）
   │  │  └─ AmountText.vue      # 统一调用 @family-finance/shared formatMoney/formatSignedProfit + JetBrains Mono 等宽渲染
   │  └─ business/
   │     ├─ MemberFilterBar.vue # 基于 ElCheckTag 的成员筛选胶囊（全部 / 本人 / 各成员，含已移出成员历史标识）
   │     └─ TransactionRow.vue  # 移动端紧凑收支流水行（含 ElTag 类型/记账人角标与可编辑态操作按钮）
   └─ views/
      ├─ auth/
      │  ├─ SetupView.vue       # 首次初始化（家庭名、时区、管理员邮箱/昵称/密码）
      │  ├─ LoginView.vue       # 邮箱密码登录（展示 429 锁定提示与字段校验）
      │  ├─ InviteAcceptView.vue# 邀请链接核验与成员注册加入
      │  └─ ResetPasswordView.vue # 管理员发放的一次性重置密码落地页
      ├─ ledger/
      │  ├─ OverviewView.vue    # 家庭总览仪表盘（/，今日与本月概览卡片、支出构成环形图、最近流水与快捷弹窗入口）
      │  ├─ TodayView.vue       # 日常收支明细（/ledger，日期切换、收支/结余 Metric Card、ElTable 流水明细、弹窗编辑与删除）
      │  ├─ TransactionFormView.vue # 记一笔 / 编辑记账独立路由兜底页（与 TransactionModal 共享校验与幂等规则）
      │  └─ MonthView.vue       # 月度报表（/month，ElDatePicker 月份切换、月合计卡片、支出构成、月历打点、成员筛选、导出 CSV）
      ├─ holdings/
      │  ├─ HoldingsListView.vue   # 理财总览（总市值/累计收益、30天到期/未更新提醒、ElTable 持仓分布、快速加仓/更新/赎回弹窗、底部免责文案）
      │  ├─ HoldingCreateView.vue  # 新建理财产品独立路由兜底页（默认优先使用 HoldingCreateModal 弹窗）
      │  └─ HoldingDetailView.vue  # 产品详情、四个核心指标卡、ElDescriptions 档案、ElTable 变动记录、编辑与变动 ElDialog 弹窗
      └─ settings/
         ├─ SettingsView.vue       # 家庭与设置总入口（ElCard + ElForm 个人资料与改密、家庭信息与时区、退出登录）
         ├─ MembersManageView.vue  # 成员 ElTable 列表、邀请链接生成/复制/作废、角色切换、生成重置密码链接、移除成员
         ├─ CategoriesManageView.vue # 收支分类管理（ElTabs + ElTable + ElSwitch 启用/停用与未使用删除）
         ├─ InstitutionsManageView.vue # 理财机构管理（ElTable 行内改名含预置、无引用删除）
         └─ CsvImportView.vue      # CSV 导入（ElUpload 拖拽上限 5MB / 文本粘贴、ElAlert 成功与前 20 条报错明细展示）
```

---

## 4. 视觉设计系统与响应式规范（对齐 Stitch `Sovereign Ledger`）

视觉风格融合 **Corporate Modern** 与高密度 **Swiss Modernism**：克制、精准、低视觉噪音，通过结构化 `1px` 细边框、极浅蓝灰画布、明确字号对比和等宽金融数字建立专业账本信任感。

### 4.1 字体与图标规范（严禁外部 CDN）

1. **混合字体栈（`src/styles/fonts.css` + `src/styles/tokens.css`）**：
   - 仅打包拉丁/数字/符号轻量子集（`@fontsource-variable/hanken-grotesk` 与 `@fontsource-variable/jetbrains-mono`），中文统一回退到各平台高质量系统无衬线黑体，兼顾设计还原度与手机端秒开体验：
   ```css
   :root {
     --font-sans: 'Hanken Grotesk Variable', 'Hanken Grotesk', 'PingFang SC',
       'Hiragino Sans GB', 'HarmonyOS Sans SC', 'Microsoft YaHei', system-ui,
       -apple-system, sans-serif;
     --font-mono: 'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace,
       'SFMono-Regular', Menlo, Monaco, Consolas, monospace;
   }
   ```
   - **数字排布铁律**：所有金额、百分比、日期、时间戳和统计计数必须使用 `font-family: var(--font-mono)`，并全局附加 `font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1;`，杜绝数字列宽抖动。
   - **后端 CSP 兼容**：`packages/server/src/app.ts` 中的 `@fastify/helmet` 已配置 `fontSrc: ["'self'", 'data:']`，通过 `@fontsource-variable/*` 本地打包无需放宽任何外域 CSP 策略。
2. **图标规范（`lucide-vue-next`）**：
   - 全站统一使用 `lucide-vue-next` 按需导入（如 `Calendar`、`Plus`、`TrendingUp`、`PieChart`、`Settings`、`Trash2`、`Pencil`、`Download`、`Upload`、`ShieldCheck`、`AlertTriangle`）。
   - 默认描边宽度统一为 `:stroke-width="1.75"`，常规尺寸分四档：`16px`（表格/徽章内嵌）、`18px`（按钮与输入框前缀）、`20px`（导航 Tab 与列表项）、`24px`（空状态或标题强调）。

### 4.2 色彩令牌（`src/styles/tokens.css`）

```css
:root {
  /* 画布与表面 */
  --color-canvas: #f8fafc;
  --color-surface: #ffffff;
  --color-surface-subtle: #f1f5f9;
  --color-surface-hover: #f8fafc;

  /* 边框与分割线 */
  --color-border: #e2e8f0;
  --color-border-strong: #cbd5e1;
  --color-divider: #f1f5f9;

  /* 主文本与品牌锚点 */
  --color-ink: #0f172a;
  --color-ink-secondary: #1e293b;
  --color-muted: #64748b;
  --color-placeholder: #94a3b8;

  /* 交互强调色 */
  --color-accent: #2563eb;
  --color-accent-hover: #1d4ed8;
  --color-accent-ring: rgba(37, 99, 235, 0.15);

  /* 基础语义色 */
  --color-emerald: #059669;
  --color-emerald-bright: #10b981;
  --color-emerald-bg: #ecfdf5;
  --color-emerald-border: #a7f3d0;

  --color-rose: #e11d48;
  --color-rose-bright: #f43f5e;
  --color-rose-bg: #fff1f2;
  --color-rose-border: #fecdd3;

  --color-amber: #b45309;
  --color-amber-bg: #fffbeb;
  --color-amber-border: #fde68a;

  /* 业务语义映射：日常收支（收入绿 / 支出红） */
  --color-ledger-income: var(--color-emerald);
  --color-ledger-income-bg: var(--color-emerald-bg);
  --color-ledger-expense: var(--color-rose);
  --color-ledger-expense-bg: var(--color-rose-bg);

  /* 业务语义映射：理财累计收益（严格遵循 PRD 5.5.8 国内红涨绿跌，且必须始终带 +/- 符号） */
  --color-holding-gain-up: var(--color-rose);
  --color-holding-gain-up-bg: var(--color-rose-bg);
  --color-holding-gain-up-border: var(--color-rose-border);
  --color-holding-gain-down: var(--color-emerald);
  --color-holding-gain-down-bg: var(--color-emerald-bg);
  --color-holding-gain-down-border: var(--color-emerald-border);
}
```

### 4.3 排版阶梯、圆角、间距与层级阴影

- **字号阶梯**：
  - 页面标题：`headline-lg`（PC `32px/40px`、H5 `24px–26px/32px`，`font-weight: 600`）
  - 区块标题：`headline-sm`（`20px/28px`，`600`）与 `title-md`（`16px/24px`，`600`）
  - 正文：`body-md`（`14px/20px`，`400`）、`body-sm`（`12px/16px`，`400`）
  - 金融核心指标：`metric-lg`（`28px/36px`，`600`，`JetBrains Mono`）、`metric-md`（`18px/24px`，`500`，`JetBrains Mono`）
  - 表格列头/微标签：`label-md`（`12px/16px`，`500`）、`label-sm`（`11px/14px`，`500`，`letter-spacing: 0.04em`）
- **圆角与形状**：
  - 主数据卡片与分析容器：`--radius-card: 1rem`（H5）~ `1.25rem` / `1.5rem`（PC 指标大卡），`1px solid var(--color-border)`
  - 表单输入框与按钮：`--radius-control: 0.5rem`（`8px`）
  - 状态标签与成员筛选胶囊：`--radius-pill: 9999px`
  - 数据表格外框圆角 `1rem` + `overflow: hidden`，内部单元格保持 `0px` 直角线条
- **层级阴影（Level 0–3）**：
  - Level 0（画布）：`#f8fafc` 扁平无阴影
  - Level 1（卡片与指标组件）：`0 1px 3px rgba(15, 23, 42, 0.04), 0 4px 8px -2px rgba(15, 23, 42, 0.02)`
  - Level 2（下拉面板与筛选浮层）：`0 4px 16px -2px rgba(15, 23, 42, 0.08), 0 2px 6px -1px rgba(15, 23, 42, 0.04)`
  - Level 3（模态弹窗与删除确认）：`0 20px 25px -5px rgba(15, 23, 42, 0.12), 0 8px 10px -6px rgba(15, 23, 42, 0.06)` + 背景遮罩 `rgba(15, 23, 42, 0.40)` + `backdrop-filter: blur(4px)`
- **按钮规范**：
  - Primary（记一笔 / 保存）：`#0f172a` 深墨底白字 + 顶部微高光 `inset 0 1px 0 rgba(255,255,255,0.12)`，Hover `#1e293b`
  - Secondary：`#ffffff` 底 + `1px solid #cbd5e1` + `#0f172a` 字，Hover `#f8fafc`
  - Accent（关键引导）：`#2563eb` 底白字
  - Destructive（删除/移除）：`#fff1f2` 浅红底 + `#e11d48` 边框与文字，Hover 反转 `#e11d48` 底白字

### 4.4 响应式双端布局规范（PC + H5 自适应）

遵循 **移动优先（Mobile-First）编写 CSS，向上渐进增强至 PC 工作台**：
- **H5 移动端（`< 768px`，对标 Stitch 390px 稿）**：
  - 单列流式布局（边距 `1rem`，卡片内边距 `1rem`，间距 `0.75rem`）；
  - 底部固定 `BottomTabBar`（4 主 Tab + 快捷「记一笔」入口），底部主内容预留 `calc(68px + env(safe-area-inset-bottom))`；
  - 流水与理财列表以紧凑双行卡片呈现。
- **平板（`768px – 1023px`）**：
  - 指标汇总卡横排 2–3 列，页面最大宽 `720px` 居中，仍沿用底部导航栏。
- **PC 桌面端（`>= 1024px` / `1280px+`，对标 Stitch 1280px 稿）**：
  - 隐藏底部 `BottomTabBar`，切换为左侧固定 `DesktopSidebar`（宽 `240px`）+ 右侧主工作区（`max-width: 1120px`，外边距 `2rem`，卡片内边距 `1.5rem`，12 列 CSS Grid 间距 `1.25rem`）；
  - 「今天」页与「月概览」页上方横排 3 列 Metric Cards（收入 / 支出 / 结余），下方以清晰表头数据表展示流水与月历+构成双栏排布；
  - 「理财总览」页以机构卡片分组 + 表格式产品行呈现，底部保留 PRD 要求的固定提示语：「买入和赎回不计入收入和支出，理财收益不会自动记进账本。」

---

## 5. 关键技术规范与交互守则

### 5.1 统一 API 客户端与错误处理（`src/api/client.ts`）

1. **请求配置**：
   - 所有请求统一使用 `fetch('/api/...', { credentials: 'include', ... })`，依赖同源 Cookie 会话；仅对 JSON 请求设置 `Content-Type: application/json`，CSV 上传（`FormData`）由浏览器自动生成 `multipart/form-data` boundary。
   - **禁止**在前端任何位置使用 `localStorage` / `sessionStorage` 存储用户身份、Token 或敏感账目明文。
2. **统一错误模型 `ApiError`**：
   - 非 2xx 响应统一解析后端 JSON `{ code, message, fieldErrors }` 并抛出 `ApiError(status, code, message, fieldErrors)`。
   - **全局 401 拦截**：除 `/api/bootstrap` 与公开认证页（`/login`、`/setup`、`/invite/*`、`/reset-password/*`）外，任何业务接口返回 `401 UNAUTHORIZED` 时：
     - 若处于非表单浏览页，立即清空 `authStore.user` 并导航至 `/login`；
     - 若用户正在表单提交保存时遇到 `401`，保留表单已填输入并展示 `MESSAGES.sessionExpiredOnSave`（「登录已过期，请重新登录后再保存」），提供重新登录入口。
   - **全局 409 `VERSION_CONFLICT` 处理**：编辑收支、理财产品或理财变动返回 `409` 时，展示明确提示（`MESSAGES.versionConflict`），并引导用户刷新当前记录最新数据与 `version`，禁止静默覆盖。
   - **字段错误映射**：表单页提交前先用 `@family-finance/shared` 的 `validate*` 做前端即时校验；提交后若后端返回 `400 VALIDATION_ERROR` 且含 `fieldErrors`，直接合并映射到对应表单字段下方，并展示顶部摘要提示。

### 5.2 幂等性与防重复提交（TF6）

- 在「记一笔」（`POST /api/transactions`）和「新增理财变动」（`POST /api/holdings/:id/events`）表单初始化时，前端调用 `crypto.randomUUID()` 生成稳定的 `clientId`。
- 用户在弱网下连续点击或超时重试时，携带同一个 `clientId` 提交；只有当接口明确返回成功（200/201）并离开表单，或点击「再记一笔」/ 主动重置表单时，才重新生成新的 `clientId`。
- 断网或请求异常时，绝不显示「已记下」，展示 `MESSAGES.networkSaveFailed` 并保留全部表单输入；提交期间按钮置为 `disabled` + loading 态。

### 5.3 软删除与 5 秒撤销条（`stores/undo.ts`）

- 任何删除操作（删除收支、删除理财产品、删除单条理财变动）成功后：
  1. 列表立即乐观移除（或重新拉取最新列表与汇总）；
  2. 底部弹出全局 `UndoToast`（显示「已删除」+ 5 秒倒计时 +「撤销」按钮）；
  3. 若已有未过期的上一条撤销条，新删除覆盖旧提示；
  4. 用户点击「撤销」时调用对应 `POST /api/.../:id/restore`（后端拥有 15 秒宽限窗兼容弱网），成功后刷新当前视图与汇总数据并提示 `MESSAGES.restoredToast`（「已恢复」）；若恢复失败，展示后端返回的中文错误提示。

### 5.4 权限可视化与状态标识

- 根据后端返回的 `canEdit` 字段决定是否显示「编辑 / 删除」操作入口；普通成员查看他人记录时隐藏改删入口，仅保留只读展示与「记账人」昵称（已移出成员保留历史昵称并附带「已移出」中性徽章）。
- 仅 `admin` 角色在设置页展示「家庭设置」「成员与邀请」「分类管理」「机构管理」「CSV 导入」等管理员专属入口。
- 收支明细除颜色外，必须保留「收入 / 支出」文字标签；理财收益除红涨绿跌外，必须始终携带 `+` / `-` 符号（调用 `@family-finance/shared` 的 `formatSignedProfit`）。

### 5.5 CSV 导出与导入交互

- **导出 CSV**：直接触发浏览器下载 `GET /api/transactions/export.csv`（由后端返回 `Content-Disposition` 与 UTF-8 BOM 8 列文件），无需前端拼装 CSV；当无记录时按钮置灰提示。
- **导入 CSV**：仅管理员可见；支持选择 `.csv` 文件（前端预校验大小 `<= 5MB`）或直接粘贴 CSV 文本；若后端返回 400 错误列表（最多前 20 条），在页面内以结构化列表逐行展示行号与错误原因，方便用户修正后整批重试；导入成功提示「已导入 X 笔，跳过重复 Y 笔」。

---

## 6. 实施步骤与验收标准

1. **依赖与设计令牌落地**：安装 `@fontsource-variable/hanken-grotesk`、`@fontsource-variable/jetbrains-mono`、`lucide-vue-next`，编写 `styles/fonts.css`、`styles/tokens.css`、`styles/base.css`、`api/client.ts`、`stores/auth.ts`、`router/index.ts` 与响应式 `AppShell`，打通 `/api/bootstrap`、`/api/setup`、`/api/auth/login` 联调。
2. **核心记账闭环**：实现 `TodayView`、`TransactionFormView`（含「再记一笔」）、`MonthView` 与全局 `UndoToast`，验证跨时区 `today`、默认值记忆、UUID 幂等、乐观锁冲突提示、成员筛选与 PC/H5 双端布局。
3. **理财模块闭环**：实现 `HoldingsListView`、`HoldingCreateView`、`HoldingDetailView`，验证 30 天到期/未更新提醒、国内红涨绿跌与正负号、变动时序错误提示、全部赎回自动归档至已结清与删除撤销。
4. **家庭管理与 CSV**：实现 `InviteAcceptView`、`ResetPasswordView` 与 `settings/*` 全部管理页面。
5. **自动化检查与最终门禁**：
   - 为 `api/client.ts`、`router/index.ts`（守卫状态机）、`stores/undo.ts` 编写 Vitest 单测；
   - 在仓库根目录执行 `pnpm typecheck && pnpm test && pnpm build`，确保 `vue-tsc --noEmit`、`vite build` 与后端全量测试全部通过且零报错，且生产静态托管下零外部字体/图标网络请求。
