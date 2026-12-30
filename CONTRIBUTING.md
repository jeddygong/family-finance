# Contributing to Family Finance

Thank you for your interest in **Family Finance**! Contributions via issues, feature suggestions, and pull requests are always welcome.

For bug reports and feature requests, please use the [issue templates](https://github.com/jeddygong/family-finance/issues/new/choose). For suspected security vulnerabilities, please report them privately following [SECURITY.md](./SECURITY.md). Documentation is maintained in both English ([README.md](./README.md)) and Simplified Chinese ([README.zh-CN.md](./README.zh-CN.md)); please update both when changing deployment or setup workflows. Use only the synthetic demo ledger when taking product screenshots.

## Prerequisites

- Node.js 22 LTS
- pnpm 12.23.0 (matching the repository and CI)

## Local Development

1. Fork the repository and clone it locally, replacing `YOUR_NAME` with your GitHub username:

```bash
git clone https://github.com/YOUR_NAME/family-finance.git
cd family-finance
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile
```

2. The development server reads process environment variables. Refer to the [server environment example](./packages/server/.env.example) (dev scripts do not automatically load `.env` files in that directory). To use an isolated development database, run the following in the terminal where you start the backend:

```bash
export DATABASE_PATH="$PWD/packages/server/data/development.db"
```

3. Start the backend and frontend dev servers in separate terminals:

```bash
# Terminal 1: start the backend API (defaults to http://127.0.0.1:3000)
pnpm dev:server

# Terminal 2: start the Vite frontend dev server (defaults to http://localhost:5173, proxies /api automatically)
pnpm dev:web
```

## Architecture Conventions

- **Market data**. Use the [server-only market package](./packages/market) for quote providers, test symbols, quota limits, response validation and ECB rates. The server schedules requests, manages credentials, tracks and enforces quotas, caches quotes and writes to the ledger. The browser imports shared contracts only.
- **Single source of truth (`@family-finance/shared`)**: Currency cent conversions and formatting, family-timezone date calculations, Zod validation schemas, shared message definitions (`MESSAGES`), CSV parsing, and core investment holding calculations live in `packages/shared`. Do not duplicate this logic across frontend and backend.
- **Bilingual UI (`packages/web/src/i18n`)**: Keep user-facing UI strings localized in both English (`en.ts`, default) and Simplified Chinese (`zh-CN.ts`).
- **Zero external CDN dependencies**: Fonts (`@fontsource-variable/*`), icons (`lucide-vue-next`), and UI components (`element-plus`) are bundled locally by Vite to stay compatible with the backend's strict CSP policy.
- **No redundant aggregate persistence**: Daily/monthly totals, category shares, current holding market values, and cumulative returns are derived on the fly from ledger entries rather than stored as duplicate summary fields.

## Pre-Submission Checks

Before opening a pull request, run the full verification suite from the repository root:

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter @family-finance/web build:demo
```

CI also builds the Docker image from the commit snapshot and verifies initial setup, container restarts, and online backups against a disposable ledger. Review `git diff --cached` carefully to ensure no real financial ledgers, personal configs, credentials, or unredacted screenshots are included.

## Commit Convention

Please follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` New feature
- `fix:` Bug fix
- `refactor:` Code refactoring without changing external behavior
- `docs:` Documentation updates
- `test:` Adding or updating tests
- `chore:` Build configuration, dependency updates, and maintenance

## Releases

When cutting a stable release, maintainers sync the version number across the root `package.json` and all three workspaces, and add a matching `## vX.Y.Z — YYYY-MM-DD` section to [CHANGELOG.md](./CHANGELOG.md). Wait for CI on `main` to pass before creating and pushing the tag for that commit.

The [release workflow](./.github/workflows/release.yml) builds and verifies the container on both AMD64 and ARM64, then publishes the GHCR images and GitHub Release. After publishing, verify anonymous image pulls, offline image archives, checksums, and installation links in both language READMEs. Always publish fixes under a new tag and keep existing tags and release assets intact.
