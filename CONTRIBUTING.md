# Contributing to Family Finance

感谢你关注 **Family Finance（日账 · 家庭版）**！欢迎通过 Issue 反馈问题、提出建议或提交 Pull Request。

## 开发环境要求

- Node.js 22 LTS
- pnpm 12.23.0，与仓库和 CI 保持一致

## 本地开发流程

1. Fork 仓库后克隆到本地，将 `YOUR_NAME` 替换为你的 GitHub 用户名。

```bash
git clone https://github.com/YOUR_NAME/family-finance.git
cd family-finance
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile
```

2. 开发服务使用进程环境变量。可参考[后端配置示例](./packages/server/.env.example)，开发脚本不会自动加载该目录下的 `.env`。若要使用独立的开发账本，可在启动后端的终端中执行以下命令。

```bash
export DATABASE_PATH="$PWD/packages/server/data/development.db"
```

3. 分别启动后端与前端开发服务。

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

提交 PR 前，请在仓库根目录运行以下检查。

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter @family-finance/web build:demo
```

CI 还会从提交快照构建容器，使用独立的虚构账本验证初始化、容器重建和在线备份。请检查 `git diff --cached`，确保没有真实账本、个人配置、访问凭据或未脱敏的截图。

## Commit 规范

建议使用 [Conventional Commits](https://www.conventionalcommits.org/) 格式。

- `feat:` 新功能
- `fix:` Bug 修复
- `refactor:` 重构（不改变外部行为）
- `docs:` 文档更新
- `test:` 测试补充或修复
- `chore:` 构建配置、依赖更新等杂项
