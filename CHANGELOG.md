# Changelog

[All releases](https://github.com/jeddygong/family-finance/releases)

## v1.0.0 — 2026-12-28

### First stable release

- **Shared ledger**: Create a family, invite members, filter transactions by member, categorize entries, record quickly, undo deletions, and review monthly reports.
- **Investment holdings**: Manually track purchases, valuations, and redemptions with maturity reminders, calculated separately from day-to-day spending.
- **Import & backups**: Import and export 7-column and 8-column transaction CSV files, and run online SQLite backups with integrity checks.
- **Deployment**: Prebuilt Linux AMD64 and ARM64 container images on GHCR, standalone Compose file, offline image archives, and SHA-256 checksums.
- **Public demo**: Try the [browser demo](https://jeddygong.github.io/family-finance/) with synthetic data that resets on refresh. (In v1.0.0, the interface was Simplified Chinese only.)

For a new installation, download the attached `docker-compose.yml` into an empty directory, run `docker compose up -d --wait`, and open [localhost:3000](http://localhost:3000). Back up existing installations and check volume mappings before upgrading. See the [v1.0.0 guide](https://github.com/jeddygong/family-finance/blob/v1.0.0/README.en.md).
