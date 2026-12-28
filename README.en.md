# Family Finance · 日账

[简体中文](./README.md) · **English**　|　[Try the demo](https://jeddygong.github.io/family-finance/) · [Download](https://github.com/jeddygong/family-finance/releases/latest) · [Changelog](./CHANGELOG.md) · [Security](./SECURITY.md)

Keep a shared household ledger, see who spent what, and track investments separately. Each installation serves one household and stores its records in a SQLite database you control. The web interface is in Simplified Chinese and works on desktop and mobile.

[![The dashboard showing income, expenses, savings and investment allocation](./docs/screenshots/overview.png)](https://jeddygong.github.io/family-finance/)

[Add a sample expense](https://jeddygong.github.io/family-finance/#/ledger) and see how the [monthly report](https://jeddygong.github.io/family-finance/#/month) changes. The demo and screenshots use fictional data. Changes stay in the current page and reset on refresh. Keep real records and passwords out of the demo.

[Docker quick start](#docker-quick-start) · [Backups and recovery](#backups-and-recovery) · [Development](#development) · [Contributing](./CONTRIBUTING.md) · [MIT license](./LICENSE)

## Features

- **Daily transactions**. Record income and expenses, filter by category or member, and undo a deletion within five seconds. Dates follow the household time zone.
- **Family accounts**. An administrator creates the household and shares one-time invitations and password reset links. Removing a member preserves their transaction history.
- **Investments**. Record purchases, valuations and redemptions manually. Review gains and maturity reminders without counting investments as everyday spending. There is no bank connection.
- **Data portability**. Import seven- or eight-column transaction CSV files and export the ledger. Use a database backup to preserve users, investments and other application data.

<details>
<summary>See the monthly report, investment dashboard and mobile ledger</summary>

### Monthly report

![Monthly totals, member filters, transaction calendar and expense categories](./docs/screenshots/month.png)

### Investment dashboard

![Holdings grouped by institution and product type with maturity alerts](./docs/screenshots/holdings.png)

### Mobile ledger

<img src="./docs/screenshots/mobile.png" alt="Mobile transaction list with category shortcuts" width="320">

</details>

## Docker quick start

For a fresh installation, use Docker Engine with a recent Compose plugin that supports `up --wait`. Docker Engine 28 or later is recommended. See [port publishing](https://docs.docker.com/engine/network/port-publishing/).

### Use a prebuilt image

Download the [standalone v1.0.0 Compose file](https://github.com/jeddygong/family-finance/releases/download/v1.0.0/docker-compose.yml) in a new directory. Docker selects the Linux AMD64 or ARM64 image automatically. Git and Node.js are optional.

```bash
mkdir family-finance && cd family-finance
curl -fL https://github.com/jeddygong/family-finance/releases/download/v1.0.0/docker-compose.yml -o docker-compose.yml
docker compose up -d --wait
docker compose ps
```

The versioned image is `ghcr.io/jeddygong/family-finance:1.0.0`. For offline use, download the matching image archive, `docker-compose.yml` and `SHA256SUMS` from the [release](https://github.com/jeddygong/family-finance/releases/tag/v1.0.0). Verify the checksums of both files before loading. The following commands use Linux AMD64. Substitute `arm64` on ARM64 hosts.

```bash
sha256sum --check --ignore-missing SHA256SUMS
docker load -i family-finance-1.0.0-linux-amd64.tar.gz
docker compose up -d --no-build --pull never --wait
```

### Build from source

If you plan to change the code, use the [repository Compose file](./docker-compose.yml) instead of the standalone download.

```bash
git clone https://github.com/jeddygong/family-finance.git
cd family-finance
docker compose up -d --build --wait
```

### Create your household

Open [http://localhost:3000](http://localhost:3000) and follow the one-time setup to create the household and first administrator. On a remote host, finish setup over an SSH port forward before exposing the site externally.

A single Fastify process serves the UI and API. The default port is bound to `127.0.0.1:3000` on the host. Check it with `curl -fsS http://127.0.0.1:3000/api/health`.

> **Existing installations**. Make a backup and confirm the volume mappings first. If you already use host directories, set the original `DATA_DIR_HOST` and `BACKUP_DIR_HOST` values and preserve your proxy configuration. If setup opens unexpectedly, check the project name and mounts before proceeding. Do not initialize a second household.

### Configuration

Defaults work without an environment file. For overrides, create `.env` next to `docker-compose.yml` using [.env.example](./.env.example) as a guide. Preserve any existing configuration. Apply changes with `docker compose up -d --wait`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `APP_BIND_PORT` | `3000` | Port published on the host loopback address |
| `APP_ORIGIN` | `http://localhost:<host port>` | Browser origin, including scheme and any nonstandard port |
| `COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS |
| `TRUST_PROXY` | `false` | Enable only when all traffic passes through a trusted proxy that replaces client forwarding headers |
| `DATA_DIR_HOST`, `BACKUP_DIR_HOST` | Separate named volumes | Optional absolute host directories writable by UID/GID 1000 |
| `BACKUP_RETENTION_DAYS` | `30` | Remove expired script backups on each successful backup |
| `LOG_LEVEL` | `warn` | Temporarily use `info` to troubleshoot and redact logs before sharing |

For HTTPS, point a reverse proxy on the host at `http://127.0.0.1:3000`. Replace the example origin with the address users visit. If login or saving returns 403, compare the browser origin with `APP_ORIGIN`. Browsers treat `localhost` and `127.0.0.1` as distinct hosts.

```dotenv
APP_ORIGIN=https://ledger.example.org
COOKIE_SECURE=true
```

## Backups and recovery

The main database lives at `/data/family-finance.db`. Backups live in `/backups`. Keep the [Compose project name](https://docs.docker.com/compose/how-tos/project-name/) stable so that recreated containers reuse the same [volumes](https://docs.docker.com/engine/storage/volumes/). **Do not run `docker compose down -v` on a live ledger.** It deletes project volumes.

### Back up

Run the online SQLite backup from your Compose directory. Check for `ok: true` in the result. The script runs `VACUUM INTO` and checks database integrity. Schedule it separately if you want recurring backups.

```bash
docker compose exec -T app node dist/scripts/backup.js
```

Replace the sample filename with the one returned in `backupPath`. Store an encrypted copy on another device.

```bash
mkdir -p "$HOME/ledger-backups"
chmod 700 "$HOME/ledger-backups"
docker compose cp app:/backups/family-finance-YYYYMMDD-HHMMSS.db "$HOME/ledger-backups/"
```

### Upgrade

Verify a backup first. The server runs migrations at startup. For a prebuilt image, compare the new Compose file with your current settings. Update the image version while preserving the project name, volumes and `.env`. Run `docker compose pull app` followed by `docker compose up -d --wait`.

For a source checkout, record the current commit and rebuild in the original directory.

```bash
git rev-parse HEAD
git pull --ff-only
docker compose up -d --build --wait
docker compose ps
```

### Test a restore

Use the application version corresponding to the backup. Replace the sample filename and run the following in Bash. It starts a separate project on port 3080 using fresh volumes. For the standalone Compose file, pull or load the image first.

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
  if [ -f Dockerfile ]; then restore build app; fi
  restore run --rm --no-deps -T app sh -ec '
    umask 077
    test ! -e "$DATABASE_PATH"
    cat > "$DATABASE_PATH"
  ' < "$backup"
  restore up -d --no-build --wait
)
```

Check the household, transactions and investments at [localhost:3080](http://localhost:3080). Keep the original volumes intact. Stop the recovery project with the printed project name in place of the example below.

```bash
docker compose -p ledger-restore-1234567890 --env-file /dev/null -f docker-compose.yml stop
```

## Development

Use Node.js 22 LTS and pnpm 12.23.0. Install from the repository root and run the two development servers in separate terminals.

```bash
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile

# Terminal 1
pnpm dev:server
# Terminal 2
pnpm dev:web
```

Open [localhost:5173](http://localhost:5173). Vite forwards `/api` to port 3000, which also serves the default Docker installation. The development server uses process environment variables and defaults to `packages/server/data/family-finance.db`. See the [server settings](./packages/server/.env.example).

| Package | Responsibility |
| --- | --- |
| [shared](./packages/shared) | TypeScript, Zod, integer cent amounts, family dates, validation, CSV and holding calculations |
| [server](./packages/server) | Fastify, Drizzle ORM, better-sqlite3, sessions, permissions, migrations and backups |
| [web](./packages/web) | Vue 3, Vite, Pinia and Element Plus for desktop and mobile |

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter @family-finance/web build:demo
```

Run `pnpm --filter @family-finance/web dev --mode demo` to preview the demo at the printed `/family-finance/` URL. Pushes to `main` run [CI](./.github/workflows/ci.yml) and [publish the demo](./.github/workflows/pages.yml). Self-hosted installations are updated by their operators.

### Run the built application with Node.js

After `pnpm build`, Fastify can serve the compiled site directly. This local HTTP example uses a separate database. Finish setup privately and configure HTTPS and secure cookies before exposing a site externally.

```bash
cd packages/server
NODE_ENV=production APP_ORIGIN=http://localhost:3000 COOKIE_SECURE=false \
  DATABASE_PATH=./data/self-hosted.db node dist/index.js
```

To load an explicit server configuration, use `node --env-file=.env dist/index.js` and `node --env-file=.env dist/scripts/backup.js` from `packages/server`.

## Contributing

Read the [contribution guide](./CONTRIBUTING.md) or [open an issue](https://github.com/jeddygong/family-finance/issues/new/choose). Use fictional data and remove personal information from screenshots. [Report vulnerabilities privately](./SECURITY.md).
