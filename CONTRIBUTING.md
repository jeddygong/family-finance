# Contributing to Family Finance

感谢你关注 **Family Finance（日账 · 家庭版）**！欢迎通过 Issue 反馈问题、提出建议或提交 Pull Request。

## 开发环境要求

- **Node.js**: `>= 22.0.0`
- **pnpm**: `>= 10`（项目使用 `pnpm@12.23.0`）

## 本地开发流程

1. Fork 仓库并克隆到本地：

```bash
git clone https://github.com/jeddygong/family-finance.git
cd family-finance
pnpm install
```

2. 准备后端环境变量（可选，默认使用本地 SQLite 文件）：

```bash
cp packages/server/.env.example packages/server/.env
```

3. 分别启动后端与前端开发服务：

```bash
# 终端 1：启动后端 API（默认 http://127.0.0.1:3000）
pnpm dev:server

# 终端 2：启动前端 Vite 开发服务（默认 http://localhost:5173，自动代理 /api）
pnpm dev:web
```

## 架构约定

- **单一事实来源（`@family-finance/shared`）**：金额「分」换算与格式化、家庭时区日期计算、表单 Zod 校验规则、统一中文提示文案（`MESSAGES`）、CSV 解析与理财核心算法均统一维护在 `packages/shared` 中，请勿在前后端重复实现。
- **零外部 CDN 依赖**：前端字体（`@fontsource-variable/*`）、图标（`lucide-vue-next`）与组件库（`element-plus`）均由 Vite 本地打包，兼容后端严格 CSP 策略。
- **不落库原则**：日/月汇总、支出占比、理财当前市值与累计收益均基于明细实时计算，不写入冗余汇总字段。

## 提交前检查

提交 PR 前，请确保仓库根目录下的全量门禁检查全部通过：

```bash
pnpm typecheck && pnpm test && pnpm build
```

## Commit 规范

建议使用 [Conventional Commits](https://www.conventionalcommits.org/) 格式：

- `feat:` 新功能
- `fix:` Bug 修复
- `refactor:` 重构（不改变外部行为）
- `docs:` 文档更新
- `test:` 测试补充或修复
- `chore:` 构建配置、依赖更新等杂项
