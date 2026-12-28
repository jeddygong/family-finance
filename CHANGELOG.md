# Changelog

[All releases](https://github.com/jeddygong/family-finance/releases)

## v1.1.0 — 2026-12-28

### International settings and investment tracking

- Switch between English (default) and Simplified Chinese. Setup suggests the browser’s time zone and supports searching for another.
- Choose one of 35 household currencies at setup. The choice is fixed, and CSV imports use the household currency without conversion.
- Import English or Chinese transaction CSV files and export column names and transaction types in the current interface language.
- Start with an empty institution list or one of five regional presets. Admins can add their own banks and brokers.
- Track eight asset types with manual valuations. Each member can choose red or green for gains. No external quotes are fetched.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.1.0/README.md#back-up) before starting the new version. The database migrates automatically on startup. Existing ledgers keep CNY, their original amounts, institutions, and holding history.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.1.0` supports Linux AMD64 and ARM64. Offline archives and SHA-256 checksums are attached.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.1.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.1.0/README.zh-CN.md)

## v1.0.0 — 2026-12-28

### First stable release

- **Shared ledger**: Create a family, invite members, filter transactions by member, categorize entries, record quickly, undo deletions, and review monthly reports.
- **Investment holdings**: Manually track purchases, valuations, and redemptions with maturity reminders, calculated separately from day-to-day spending.
- **Import & backups**: Import and export 7-column and 8-column transaction CSV files, and run online SQLite backups with integrity checks.
- **Deployment**: Prebuilt Linux AMD64 and ARM64 container images on GHCR, standalone Compose file, offline image archives, and SHA-256 checksums.
- **Public demo**: Try the [browser demo](https://jeddygong.github.io/family-finance/) with synthetic data that resets on refresh. (In v1.0.0, the interface was Simplified Chinese only.)

For a new installation, download the attached `docker-compose.yml` into an empty directory, run `docker compose up -d --wait`, and open [localhost:3000](http://localhost:3000). Back up existing installations and check volume mappings before upgrading. See the [v1.0.0 guide](https://github.com/jeddygong/family-finance/blob/v1.0.0/README.en.md).
