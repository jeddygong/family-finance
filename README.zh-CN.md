<p align="center">
  <img src="./packages/web/public/logo.png" alt="日账 · 家庭理财版 Logo" width="72" height="72" />
</p>

<h1 align="center">日账 · 家庭理财版</h1>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
  &nbsp;|&nbsp;
  <a href="https://jeddygong.github.io/family-finance/">在线体验</a> ·
  <a href="https://github.com/jeddygong/family-finance/releases/latest">下载稳定版</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./SECURITY.md">安全反馈</a>
</p>

和家人一起记账，按成员查看收支，单独追踪理财持仓。每个实例供一个家庭使用，账本保存在自己管理的 SQLite 数据库里。桌面和手机都可以用浏览器访问。

[![日账 · 家庭理财版财务总览，展示收支结余、支出分类与理财配置](./docs/screenshots/overview.png)](https://jeddygong.github.io/family-finance/)

**[试记一笔](https://jeddygong.github.io/family-finance/#/ledger)**，然后到[月报](https://jeddygong.github.io/family-finance/#/month)查看支出占比。演示和截图均使用虚构数据。试玩修改仅保留在当前页面，刷新后重置，请勿输入真实账单或密码。

[Docker 快速开始](#docker-快速开始) · [备份与恢复](#备份更新与恢复) · [本地开发](#本地开发) · [参与贡献](./CONTRIBUTING.md) · [MIT 许可](./LICENSE)

## 可以做什么

- **日常记账**　按家庭时区查看每日收支、月历和分类占比，按成员筛选，删除后可在 5 秒内撤销。
- **家庭协作**　管理员通过一次性链接邀请成员或帮助重置密码。移出成员后保留历史记录。
- **理财持仓**　手动记录买入、加仓、市值更新和赎回，查看累计收益及到期提醒。理财变动与日常收支分开统计，应用不会连接银行账户。
- **导入导出**　支持 7 列和 8 列收支 CSV，导入时校验并按记录编号去重。完整恢复家庭、成员和理财持仓请用数据库备份。

<details>
<summary>查看更多截图 · 月度报表、理财持仓和手机记账</summary>

### 月度报表

![按家庭成员筛选月度收支，查看日历和分类占比](./docs/screenshots/month.png)

### 理财持仓

![按机构与产品类型查看持仓，关注到期日和估值提醒](./docs/screenshots/holdings.png)

### 手机记账

<img src="./docs/screenshots/mobile.png" alt="在手机上快速记账并查看当天明细" width="320">

</details>

## 国际化设置

- **家庭记账币种**　创建时从 35 种币种中选一种，家庭收支和持仓共用，**创建后无法更改**。CSV 不含币种信息，导入前请自行核对金额，系统不会自动换汇。日元、韩元、越南盾仅支持整数金额。
- **界面语言与时区**　可随时切换英文（默认）和简体中文，切换语言不影响币种。创建家庭时默认使用浏览器时区，管理员可在设置中修改家庭时区。
- **CSV 导入导出**　表头和收支类型按当前界面语言导出，导入兼容中英文 7 列或 8 列文件。分类名、备注和成员昵称保留原文。
- **理财机构**　默认不预设，也可选用中国大陆、美国、英国、香港或台湾的机构列表。管理员可在「设置 → 理财机构管理」中添加银行或券商。
- **理财持仓**　支持现金及储蓄、定期存款、货币基金、基金、股票、ETF、债券和其他共 8 类。手动更新市值，不接入行情服务。每位成员可在「设置 → 显示偏好」中选择红涨绿跌或绿涨红跌。

## 估值与收益

旧持仓会保留历史记录，可以继续只填总市值。

1. 在「理财持仓」中填写总市值，或按份额与单价估值。创建持仓或第一次按净值估值时填入持有份额，后续加仓和部分赎回时填写变动份额。份额、单价最多支持 8 位小数，计算出总市值后再按家庭币种取整或保留小数。
2. 在「批量估值」中选择日期，每次最多更新 100 只在持产品，留空的产品保持原样。整批数据一起保存。补录净值时使用当时的份额。修改过去的交易会重算后续按净值计算的市值，手填的总市值保持不变。
3. 现金分红单独记录，已计入赎回款的分红请勿重复填写。持仓变动不会自动写入日常收支。
4. 在「收益日历与趋势」中切换单只产品或全部持仓，点击日期查看明细。全部持仓的趋势图保留已结清产品的收益，顶部概览只统计在持产品。

**累计收益** = 当前市值 + 累计赎回 + 现金分红 − 累计买入。累计收益率按累计收益除以累计买入计算。

**当日收益**是相邻两个自然日的累计收益之差。首次买入日作为基准，后续估值或全部赎回确认当天市值。当日收益率 = 当日收益 ÷（前一日市值 + 当日买入），赎回按日末发生处理。上述收益率均未年化。

例如，昨天市值 1,000，今天加仓 200，日末市值 1,212，当日收益为 12，收益率为 1%。估值日期不连续时显示区间收益。组合标记为「部分更新」时，只合计能算出当日收益的产品。全部持仓均有当日收益且计算基数都大于零时，才显示组合收益率。

产品代码和市场均选填。[行情接口](./packages/shared/src/market-data.ts)预留给后续适配，只接受产品、市场、币种、日期均匹配的已确认净值或收盘价。当前版本不会向外部请求行情，也不会自动换汇。

## Docker 快速开始

以下命令适用于新实例。需要 Docker Engine 和支持 `docker compose up --wait` 的 Compose 插件。建议使用 Docker Engine 28 或更新版本，参见 [Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。

### 使用预构建镜像

在一个新目录下载 [v1.2.0 的 Compose 文件](https://github.com/jeddygong/family-finance/releases/download/v1.2.0/docker-compose.yml)，无需安装 Git 或 Node.js。Docker 会按主机架构选择 Linux AMD64 或 ARM64 镜像。

```bash
mkdir family-finance && cd family-finance
curl -fL https://github.com/jeddygong/family-finance/releases/download/v1.2.0/docker-compose.yml -o docker-compose.yml
docker compose up -d --wait
docker compose ps
```

镜像地址为 `ghcr.io/jeddygong/family-finance:1.2.0`。正式使用时建议固定版本。离线部署请从 [Release](https://github.com/jeddygong/family-finance/releases/tag/v1.2.0) 下载对应架构的 `.tar.gz`、`docker-compose.yml` 和 `SHA256SUMS`，先核对两份文件的 SHA-256。以 Linux AMD64 为例，在下载目录执行以下命令。ARM64 主机将文件名中的 `amd64` 改为 `arm64`。

```bash
sha256sum --check --ignore-missing SHA256SUMS
docker load -i family-finance-1.2.0-linux-amd64.tar.gz
docker compose up -d --no-build --pull never --wait
```

### 从源码构建

如需修改源码，可改用仓库里的 [Compose 配置](./docker-compose.yml)。两种启动方式任选一种。

```bash
git clone https://github.com/jeddygong/family-finance.git
cd family-finance
docker compose up -d --build --wait
```

### 创建家庭

打开 [http://localhost:3000](http://localhost:3000)，按照引导创建家庭和首位管理员。初次设置只开放一次。部署在远程主机时，先通过 SSH 本地端口转发完成初始化，再开放外部访问。

[Compose](./docker-compose.yml) 只启动一个应用容器。Fastify 同时提供网页和 API，无需另装数据库、域名或隧道服务。默认仅发布到 `127.0.0.1:3000`。可用 `curl -fsS http://127.0.0.1:3000/api/health` 检查服务。

> **已有数据时先确认挂载。** 旧实例若使用宿主机目录，升级前请先备份，在根目录 `.env` 明确填写原来的 `DATA_DIR_HOST` 和 `BACKUP_DIR_HOST`，同时保留原有入口配置。如果意外出现初始化页，先停止操作并检查挂载和项目名，不要再次初始化。

### 自定义配置

默认无需 `.env`。如需修改，首次配置时参考 [.env.example](./.env.example)，在 `docker-compose.yml` 同一目录创建 `.env`，编辑后运行 `docker compose up -d --wait`。不要覆盖已有配置。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `APP_BIND_PORT` | `3000` | 本机端口。改成 `3080` 后使用 `http://localhost:3080` |
| `APP_ORIGIN` | `http://localhost:<本机端口>` | 浏览器实际访问的协议、主机和端口，用于校验写请求来源 |
| `COOKIE_SECURE` | `false` | 本机 HTTP 调试允许发送会话 Cookie，HTTPS 部署应设为 `true` |
| `TRUST_PROXY` | `false` | 仅在请求都经过可信代理、代理会覆盖客户端转发头时开启 |
| `DATA_DIR_HOST`、`BACKUP_DIR_HOST` | 各自独立的命名卷 | 可分别指定宿主机绝对路径。提前创建目录，确保容器用户 UID/GID 1000 可读写 |
| `BACKUP_RETENTION_DAYS` | `30` | 每次成功备份时清理过期的脚本备份 |
| `LOG_LEVEL` | `warn` | 调试时可临时改为 `info`，分享日志前清除敏感内容 |

使用自有域名时，可在宿主机配置 HTTPS 反向代理，转发到 `http://127.0.0.1:3000`。将以下示例域名替换为实际地址。若登录或保存请求返回 403，先核对地址栏与 `APP_ORIGIN`，注意 `localhost` 和 `127.0.0.1` 是两个来源。

```dotenv
APP_ORIGIN=https://ledger.example.org
COOKIE_SECURE=true
```

### 备份、更新与恢复

SQLite 主库位于 `/data/family-finance.db`，在线备份保存在 `/backups`。默认[数据卷](https://docs.docker.com/engine/storage/volumes/)随容器重建保留。请固定 [Compose 项目名](https://docs.docker.com/compose/how-tos/project-name/)，更换目录或项目名可能挂载新的空卷。**不要对账本实例执行 `docker compose down -v`**，该操作会删除项目命名卷。

1. **在线备份**。在项目根目录执行下列命令，确认输出中 `ok` 为 `true`。将 `backupPath` 对应的文件复制到权限受限的目录并加密保存到其他设备。脚本使用 SQLite `VACUUM INTO` 并检查完整性。需要周期备份时请另行配置定时任务。

   ```bash
   docker compose exec -T app node dist/scripts/backup.js
   ```

   把下方示例文件名替换成刚生成的实际文件名。

   ```bash
   mkdir -p "$HOME/ledger-backups"
   chmod 700 "$HOME/ledger-backups"
   docker compose cp app:/backups/family-finance-YYYYMMDD-HHMMSS.db "$HOME/ledger-backups/"
   ```

2. **更新**。升级前请先完成并核验备份。启动时会自动执行数据库迁移。从 v1.0.0 或 v1.1.0 升级到 v1.2.0 时，保留原有金额、理财机构、家庭币种和持仓变动记录。v1.0.0 创建的家庭继续使用人民币（CNY）。旧持仓的份额默认留空，可按需补录。

   - 预构建镜像用户请保留原配置，对比新版本的 Compose 文件并更新镜像版本，保持项目名、挂载和 `.env` 不变。执行 `docker compose pull app` 和 `docker compose up -d --wait`。
   - 从源码构建的用户可在原仓库目录执行以下命令。

   ```bash
   git rev-parse HEAD
   git pull --ff-only
   docker compose up -d --build --wait
   docker compose ps
   ```

3. **恢复验证**。用与备份匹配的代码，在单独的项目和空数据卷中恢复。以下命令使用 Bash，要求输入一份由备份脚本生成的文件。它将原实例的目录挂载和访问配置排除在外。先核对家庭、收支和持仓，再决定是否切换。保留原数据卷，不要把备份直接写入运行中的 SQLite 目录。

   ```bash
   (
     set -eu
     backup="$HOME/ledger-backups/family-finance-YYYYMMDD-HHMMSS.db"
     test -s "$backup"
     unset APP_IMAGE DATA_DIR_HOST BACKUP_DIR_HOST APP_ORIGIN COOKIE_SECURE TRUST_PROXY
     export APP_BIND_PORT=3080
     project="ledger-restore-$(date +%s)"
     echo "$project"
     restore() { docker compose -p "$project" --env-file /dev/null -f docker-compose.yml "$@"; }
     # 源码部署在这里构建，预构建镜像用户请事先拉取或加载对应版本
     if [ -f Dockerfile ]; then restore build app; fi
     restore run --rm --no-deps -T app sh -ec '
       umask 077
       test ! -e "$DATABASE_PATH"
       cat > "$DATABASE_PATH"
     ' < "$backup"
     restore up -d --no-build --wait
   )
   ```

   打开 [http://localhost:3080](http://localhost:3080) 检查恢复结果。核对完毕后，使用上面打印的项目名替换下方示例，停止验证实例。数据卷会保留。

   ```bash
   docker compose -p ledger-restore-1234567890 --env-file /dev/null -f docker-compose.yml stop
   ```

## 本地开发

推荐 Node.js 22 LTS 与 pnpm 12.23.0。在仓库根目录安装依赖，然后分别启动两个终端。

```bash
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile

# 终端 1
pnpm dev:server
# 终端 2
pnpm dev:web
```

打开 [http://localhost:5173](http://localhost:5173)。Vite 将 `/api` 转发到本机 3000 端口，与默认 Docker 端口相同，请避免同时占用。开发数据库默认保存在 `packages/server/data/family-finance.db`。开发脚本读取进程环境变量，见[后端配置示例](./packages/server/.env.example)。根目录的 Compose 配置只供 Docker 使用。

| 路径 | 技术与职责 |
| --- | --- |
| [packages/shared](./packages/shared) | TypeScript、Zod，统一金额分值、时区、校验、CSV 和持仓计算 |
| [packages/server](./packages/server) | Fastify、Drizzle ORM、better-sqlite3，处理会话、权限、迁移及备份 |
| [packages/web](./packages/web) | Vue 3、Vite、Pinia、Element Plus，提供中英双语桌面和移动端界面 |

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter @family-finance/web build:demo
```

本地试玩运行 `pnpm --filter @family-finance/web dev --mode demo`，打开终端显示的 `/family-finance/` 地址。推送到 `main` 后，[CI](./.github/workflows/ci.yml) 验证应用和容器，[Pages](./.github/workflows/pages.yml) 发布静态 Demo。自托管实例由部署者自行更新。

### 直接运行 Node.js 构建产物

完成 `pnpm build` 后，Fastify 可以直接托管 `packages/web/dist`。以下示例在本机 HTTP 环境运行，单独指定了数据文件，避免与开发账本混用。对外开放时同样需要先完成初始化，再配置 HTTPS 和安全 Cookie。

```bash
cd packages/server
NODE_ENV=production APP_ORIGIN=http://localhost:3000 COOKIE_SECURE=false \
  DATABASE_PATH=./data/self-hosted.db node dist/index.js
```

也可以在 `packages/server` 下准备独立配置，使用 `node --env-file=.env dist/index.js` 显式加载。使用同一份配置执行 `node --env-file=.env dist/scripts/backup.js` 可备份该实例。

## 参与贡献

欢迎按[贡献指南](./CONTRIBUTING.md)提交改进。可[反馈问题或建议](https://github.com/jeddygong/family-finance/issues/new/choose)，安全漏洞请[私下报告](./SECURITY.md)。请使用虚构数据复现问题，勿上传真实账单、数据库、访问令牌、邀请链接或密码重置链接。
