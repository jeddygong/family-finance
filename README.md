<p align="center">
  <img src="./packages/web/public/logo.png" alt="Family Finance Logo" width="72" height="72" />
</p>

<h1 align="center">Family Finance · 日账 · 家庭理财版</h1>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
  &nbsp;|&nbsp;
  <a href="https://jeddygong.github.io/family-finance/">Live Demo</a> ·
  <a href="https://github.com/jeddygong/family-finance/releases/latest">Releases</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

Keep a shared household ledger, see who spent what, and track investments separately. Each installation serves one household and stores its records in a SQLite database you control. Use it on desktop or mobile.

[![Household assets, holdings, expenses and net worth history](./docs/screenshots/overview.png)](https://jeddygong.github.io/family-finance/)

**[Add a sample expense](https://jeddygong.github.io/family-finance/#/ledger)** and see how the [monthly report](https://jeddygong.github.io/family-finance/#/month) updates in real time. The demo and screenshots use fictional data. Changes stay in the current browser tab and reset on refresh—please keep real records and passwords out of the demo.

[Docker Quick Start](#docker-quick-start) · [Backups & Recovery](#backups-and-recovery) · [Development](#development) · [Contributing](./CONTRIBUTING.md) · [MIT License](./LICENSE)

## Features

- **Daily transactions** — Record income and expenses, filter by category or member, and undo any deletion within five seconds. Dates follow the household time zone.
- **Family accounts** — An administrator initializes the household and shares one-time invite links or password reset links. Removing a member preserves their full historical ledger.
- **Investment holdings** — Record purchases, valuations, redemptions and dividends. Review gains after fees, allocation charts and 30-day maturity or stale-valuation alerts. Account links work entirely within your ledger.
- **Data portability** — Import 7- or 8-column transaction CSV files with atomic validation and automatic deduplication, or export the ledger to CSV. Use online SQLite backups for full disaster recovery.

<details>
<summary>More screenshots · Monthly report, investment dashboard, and mobile ledger</summary>

### Monthly report

![Monthly totals, member filters, transaction calendar and expense categories](./docs/screenshots/month.png)

### Investment dashboard

![Holdings grouped by institution and product type with maturity alerts](./docs/screenshots/holdings.png)

### Mobile ledger

<img src="./docs/screenshots/mobile.png" alt="Mobile transaction list with category shortcuts" width="320">

</details>

## Investments and accounts

[Back up your database](#back-up) before upgrading. Startup migrates v1.0–v1.5.1 databases automatically. An existing holding gets a default account only if its first purchase recorded a payment account. Balances, fees, adjustments and actual transactions are preserved. Unlinked ledger entries and CSV imports still count toward income and expenses only.

1. Open **Accounts** from the sidebar or the mobile overview. Enter a balance and its start date for each bank account, wallet, cash balance or other asset. Enter credit card and loan balances as positive amounts owed. Exclude any money already tracked in Holdings.
2. Each new income or expense entry requires an account. Saving the entry updates its balance. Use **Transfer** to move money or pay a credit card bill. Transfers and adjustments stay out of spending reports.
3. New positions default to **Existing holding**. Use this when your balance already reflects the purchase. Select a default account belonging to the holder to save the position. The account may have opened after the purchase. No money moves. Choose **Backfill** for later events already reflected in the balance.
4. To debit an account, choose **New purchase** and select the holder's bank, cash or wallet account. Purchases and additional buys show balances before and after the payment, including fees. If the projected balance is negative on the purchase date or today, switch to a historical entry or confirm the debit. Redemptions and cash dividends credit net proceeds. Changes, deletions and undo update balances and net worth history without creating daily income or expenses.
5. **Account activity** shows balances before and after each entry, fees and links to holdings. Filter by date or type and export the matching rows as CSV. Use **Adjust balance** to reconcile the selected day’s closing balance against your statement. Only the difference is recorded.
6. Review the overview. Assets include available cash, other positive balances and the current value of holdings. Negative balances count as debt. Net worth equals assets minus debt. The trend uses each month’s closing balance and the current month to date. Changes to past entries recalculate later months.

**Default account.** A new purchase sets the paying account as the default. You can change or remove it in holding details without affecting earlier transactions. For later purchases, redemptions and cash dividends, the form suggests the default if it is active and open on that date. You can choose another account for just that transaction.

**Accounts.** Bank, cash and digital wallet cards show the current balance, the market value of open holdings linked to that account by default, and their sum. Open the account to see the individual holdings. Household assets count each holding once. You can edit an active account's opening date up to today or its first transaction, whichever comes first. A default link alone does not limit this date.

Select a member at the top of the overview, holdings or daily ledger. Accounts and holdings are filtered by owner. Income, expenses and ledger CSV exports are filtered by the person who recorded each entry. Members can view all accounts and edit their own. Administrators can manage all accounts. Archive a zero-balance account to keep its history. Reopen it before changing linked entries.

Press **Esc** to close the topmost dropdown or dialog. If a ledger entry has unsaved changes, confirm before discarding it.

Use **Export report** for a summary of the selected member or household. The original ledger CSV format is unchanged. A full SQLite backup preserves balances, transfers and account links.

## Bank wealth products, USD investments, gold and exchanges

- Choose **Bank Wealth Product** to enter the total value or the units and unit price manually. CNY households can also [link a bank sales code or a ChinaWealth registration](#daily-market-data). Existing holdings keep their valuation method.
- The holdings list and details show **Daily gain**. A missing valuation or baseline shows **Awaiting data**. Earlier daily gains and period gains appear separately with their dates. A confirmed zero is displayed as zero.
- In a CNY household, choose **USD Investment** to enter the purchase cost in CNY or USD and subsequent transactions and valuations in USD. Review the CNY equivalent next to each amount. A new purchase debits the CNY principal and fee, each rounded to the nearest fen. An existing holding does not move cash. For a past purchase you can set a separate rate for today's valuation.
- USD forms request the latest [ECB daily reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) via the server, without sending ledger data. The displayed rate is CNY per USD. Enter the bank's actual rate to reconcile a trade or when offline. Each transaction keeps its original USD amounts and rate. Subsequent valuations reprice the USD balance without rewriting earlier account activity.
- Choose **Gold** for physical gold or a gold savings plan. Record the weight in grams and the current price per gram in the household currency, or enter a total value. To update prices automatically, an administrator can enable **Settings → Market Data → Gold prices**. Only use a custom feed that returns a price per gram. Changing a holding’s type does not convert historical quantities. Keep gold ETFs under **ETF**.
- For stocks, ETFs and funds, search for the exchange by name or code, enter a custom code, or leave it blank. Suggestions prioritize your household currency. For supported mainland China instruments, use `SH` or `SZ` for listings and `CN` for OTC funds, or leave the market blank. For US stocks, examples include `NASDAQ` and `NYSE`. Suggestions do not guarantee price coverage.
- [Back up](#back-up) before upgrading. v1.8.1 preserves holdings and saved market codes from v1.0 through v1.8.0. If a bank product is already recorded as a money market fund or another type, open the holding and use **Edit Info** to change its type. This keeps the transaction history and avoids recording the holding twice.

## International settings

- **Currency** — Choose one of 35 currencies for all transactions and holdings. **This choice is permanent.** CSV imports use the household currency without conversion. Convert any foreign amounts before importing. Use whole amounts for JPY, KRW, and VND.
- **Language and time zone** — Switch between English (default) and Simplified Chinese independently of currency. Setup suggests the browser’s time zone. An admin can change the household time zone later in Settings.
- **CSV** — Export headers and transaction types in the current interface language. Import either language with 7 or 8 columns. Category names, notes and member nicknames retain their original text.
- **Institutions** — The list starts empty by default. Choose a preset for mainland China, the US, the UK, Hong Kong, or Taiwan, or add banks and brokers as an admin in **Settings → Institutions**.
- **Holdings** — Enter market values manually for cash and savings, fixed deposits, bank wealth products, money market funds, mutual funds, stocks, ETFs, gold, bonds, and other assets. Automatic prices are optional. Each member can choose red or green for gains in **Settings → Display Preferences**.

## Valuations and returns

Existing holdings keep their history and can still use a total market value.

1. In **Holdings**, enter a total value or choose **Units × price**. Enter units when creating the holding or at its first price-based valuation. Include units on subsequent purchases and partial redemptions. Units and prices accept up to eight decimal places. Only the resulting value is rounded to the household currency.
2. Use **Batch Valuation** to update up to 100 active holdings for one date. Leave others blank. The entire batch is saved together. Backdated prices use the units held at that time. Editing a trade recalculates later price-based values and preserves manually entered totals.
3. Enter the gross dividend or redemption amount and the fee separately. Choose **Reinvest** to add the net dividend to the holding value. Include the units received when tracking units. Reinvestment leaves cash balances unchanged. Skip any dividend already included in redemption proceeds.
4. **Returns & Calendar** shows gains for today, yesterday, this month and this year. Filter by member or holding. Choose a day to see the individual results, or switch to monthly gains and select a month to open its calendar. The calendar and trend include settled positions. The open holdings total excludes them.

Monthly and annual gains include only changes fully contained within the period. A gain spanning two months can still count for the year. Incomplete periods show a partial amount or a dash. Period returns divide gains by the opening value plus purchases including fees. Rates require full coverage through the end of the period, today or settlement and a positive base for each position.

**Cumulative gain** equals market value plus net redemption proceeds and net cash dividends, less purchase costs including fees. Cumulative return divides this gain by total purchase costs.

Open the portfolio from the market value, cumulative gain, purchases or alerts card. Combine owner, product type, institution and status filters. **Active** includes positions with additional purchases. **Topped up** shows only active positions with at least one additional purchase still on record. Fully redeemed positions appear under **Redeemed**. Use **Alerts only** to narrow active positions to those with maturity or stale valuation alerts.

The list shows the first purchase date. Select the daily or cumulative gain heading to sort by amount. Select it again to reverse the order. When sorting by daily gain, positions with missing values appear last in both directions.

Open a holding’s **Gain history** to switch between daily, weekly, monthly, yearly and total gains. Weeks start on Monday. If a gap in valuations spans two periods, the chart keeps the gain in the total and leaves it out of both period bars.

Choose **Enter gain** to enter the full day's result, using a negative amount for a loss. Supply yesterday’s closing value if missing. The app calculates today’s market value from the result and trades without moving cash. Saving again replaces the day’s result. Enter USD holdings in dollars. The list shows the gain in CNY including exchange rate changes.

**Daily gain** is the change in cumulative gain since the baseline. The first purchase establishes an opening value. Gold and manual valuations use the preceding calendar day. Funds, mainland ETFs and bank products can use consecutive trading or disclosure dates confirmed in the same response. Both automatic valuations must use the same source and currency, be at most ten days apart and have no intervening unpriced transactions. The gain counts on the later quote date, including across weeks, months and years.

Daily return divides the gain by the baseline value plus subsequent purchases including fees. Redemptions are treated as end-of-day flows. These rates are not annualized.

For example, with a previous value of 1,000, a purchase of 200 and a closing value of 1,212, the daily gain is 12 and the return is 1%. An unconfirmed gap produces a period gain excluded from daily totals. A partial total includes only holdings with a daily result. The portfolio rate requires full coverage and positive calculation bases.

## Daily market data

Open **Holdings → Price updates → View details** to compare the saved valuation date, the provider’s price date and the last successful sync. **Retry failed** applies the member filter and retries only eligible failures on holdings you can edit. A verification prompt or access limit pauses requests to that source for one hour. The last valid valuations stay available.

New installations start with all quote sources off. Upgrades preserve your settings. Setup needs no API key. The public demo uses fictional prices and makes no external quote requests.

The server bundles the [market package](./packages/market) into the single `app` container. It uses the existing port and storage. Tiantian Fund, bank wealth products, ChinaWealth and gold prices have independent switches.

1. An administrator opens **Settings → Market Data**, enables a source and selects **Test connection**. Check that your account permits the intended use, including display to other household members. Under **Mainland China**, enter your own code in the dialog. For Tiantian Fund / Eastmoney, choose Fund, A-share or ETF and enter a six-digit code to see the latest published NAV or closing price and date. Gold and global providers use sample symbols. Tests count toward the source's request limit and leave holdings unchanged.
2. In **Holdings**, enter the code, market if needed, and units. Review any codes already in your ledger before enabling a source. For securities, leave the code blank to keep a holding manual. The server requests prices by instrument and currency. It never sends your units, costs, personal notes or household details. Stock, ETF and fund prices must be in the household currency.
3. In **Sync settings**, select **Sync now** to refresh all linked holdings you can edit, even with daily sync off. Save or cancel provider changes first. The last attempt time includes unsuccessful requests. With daily sync on, the server checks for new links every minute and syncs at 21:00 in the household time zone, even with the browser closed. Disable all price sources to stop automatic price requests.
4. In **Holdings**, use **Refresh prices** beside the owner filter to narrow the refresh to one member. Select **Update gain** in a position’s details to refresh just that position. Administrators can also open **Market Data** next to **Institutions**.

**Gold prices** are off by default. Upgrades preserve the existing setting. Enable the switch, then choose **Test connection** or **Sync now**. For gold in the household currency, enter the weight in grams. No code is needed. XAUS supplies a spot reference price per gram, which can differ from a bank buyback price. If a custom feed is enabled, it takes priority for gold holdings with a code. The server records the spot observation in the household time zone. Sync can also fill gaps from the latest 30 [XAUS historical observations](https://xaus.com/api/) using the published closing dates. The spot and history requests each use one quota unit, shared across eligible gold positions.

Historical prices use 31.1034768 grams per troy ounce. Non-USD ledgers use the ECB reference rate on the closing date or up to seven days earlier. Only completed spot sessions with known weights and conversion rates can fill gaps. Existing valuations take priority. A missing archive does not block the current spot price.

With Tiantian Fund / Eastmoney enabled in a CNY ledger, select **Fund** and enter a six-digit mainland fund code. Leave the market blank or choose CN. The form looks up the fund name, latest confirmed NAV and NAV date before saving. Enter your confirmed units from the fund statement. A NAV that predates the first purchase is shown for reference only. For an existing position, choose **Add units** to record the units and price together.

**Bank wealth products** are off by default. CNY households can look up CNY and USD products sold by ICBC and China Merchants Bank (CMB). These unofficial endpoints may change. Some products and fields may be unavailable. Enable only with permission for automated access.

1. ICBC needs no key. For CMB, set `MARKET_CMB_AUTH_SN` in a private `.env` beside the [repository Compose file](./docker-compose.yml). Run `docker compose up -d --build --wait` from the repository root. As an administrator, enable **Bank wealth products** under **Settings → Market Data → Mainland China**. Select **Test connection**, choose ICBC or CMB and enter the bank's sales code. The test asks only the selected bank for product details and the latest published NAV.
2. Add a **Bank Wealth Product** or **USD Investment**. Choose the distributor and enter the **Product code** shown in the bank app. This sales code is required for new holdings at either bank while the switch is on. Typing the code sends it to the selected bank for lookup. Units, amounts and account details stay local. When editing a holding, use **Check with bank** to look up an existing code.
3. Review the name, issuer, registration code, currency, risk level, investment style, share classes and latest published unit NAV and date. If **ChinaWealth** is also enabled, the server sends it a valid registration code returned by the bank to check the share list. The bank still supplies the NAV. Enter your confirmed units, save the link and enable daily sync for automatic updates. Manual entry remains available for other banks and failed lookups.
4. Save the holding after a successful lookup. Open **Product details** in the holdings list or on the holding page to view the saved bank information, including all returned share codes. Viewing this information works with the feeds switched off. Successful bank syncs update the published NAV and date while preserving manual valuations. To fill in an older holding, edit it, look up its code and save.

**Optional ChinaWealth integration**. Enable only with permission to automate access to the [disclosure platform](https://xinxipilu.chinawealth.com.cn/). Set `MARKET_CHINAWEALTH_SIGN_KEY` in a private `.env` alongside the Compose file, then run `docker compose up -d --wait`. The signing key is excluded from source control, images and database backups. Manual valuations remain available without it.

1. As a CNY household administrator, enable **ChinaWealth** under **Settings → Market Data → Mainland China**. Select **Test connection**, enter the registration code and choose the product currency (CNY or USD). The dialog retrieves the latest NAV and date automatically for a single share class. If several classes are available, select the one you hold.
2. Add or edit a **Bank Wealth Product** or **USD Investment**. If a bank lookup is active, choose **Use ChinaWealth or enter manually**. Enter the registration code from the product disclosure and select **Look up**. For example, [`Z7001626000529`](https://xinxipilu.chinawealth.com.cn/queryMenu/prodType/prodTypeDetail?prodRegCode=Z7001626000529) has multiple share classes. Match the exact code on your bank statement. The share class code `133064A` alone cannot retrieve the product from ChinaWealth and has a different NAV from `133064AM`.
3. Check the name, NAV and observation date, then enter the confirmed units. Use **Add units** for existing holdings. Product lookup sends the registration code. NAV lookup also sends the selected share class code. Sync uses the published NAV date and identifies the previous disclosure when a break separates two consecutive NAVs. Unlinking preserves the reference code and previous valuations.

**USD valuations** require a USD unit NAV. Select **USD Investment** or a **Bank Wealth Product** denominated in USD. Sync multiplies the units by the USD NAV and converts that value to CNY using the [ECB reference rate](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml) for the NAV date or the most recent observation up to seven days earlier. Missing rates leave the last valuation intact. Changing a CNY holding to **USD Investment** preserves past entries and account balances. Future entries use USD even if you later change the product type. After switching currencies, check the sales code or the registration and share class again.

**Saved ChinaWealth links** let your household reuse a verified distributor, registration and share class. Next time, select the same distributor and enter the sales code to see local matches. Choose **Verify and use** to check the share class. Local matching works with bank lookups off. Saved links never switch to a bank feed automatically.

Administrators can search, delete, import and export saved links under **Settings → Market Data → ChinaWealth → Manage saved bank codes**. JSON files contain institution and product names and the three codes. Names of institutions must match the ledger exactly. Duplicates are skipped and invalid files are rejected in full. Removing a saved link leaves existing holdings unchanged.

| Source | Coverage and credentials | Local limit per minute / rolling 24 hours |
|---|---|---|
| [Tiantian Fund / Eastmoney](https://about.eastmoney.com/home/protocol) | CNY mutual funds and supported Shanghai or Shenzhen A shares and ETFs. Choose the asset type and enter six digits. Leave the market blank or enter `CN`. Unofficial, no key. | 10 / 500 |
| Bank wealth products | ICBC needs no key. CMB requires server authorization. Both banks share the local quota. Remote restrictions pause only the affected bank. ChinaWealth lookups count separately. | 8 / 500 |
| [ChinaWealth](https://xinxipilu.chinawealth.com.cn/) | CNY and USD bank products with a confirmed share class and a unit NAV in CNY households. Requires a server signing key and a separate opt-in. Looking up the share list and checking a share class NAV each use one request, including in the test dialog. | 4 / 500 |
| [XAUS](https://xaus.com/api/) | Spot gold per gram and historical closes. No key required. | 4 / 500 |
| [Twelve Data](https://twelvedata.com/docs/market-data/time-series) | Recommended global source. Supply your key and a supported symbol, optionally an exchange or MIC. Check [data permissions](https://support.twelvedata.com/en/articles/18932660-how-you-can-use-the-data). | 8 / 800 |
| [Alpha Vantage](https://www.alphavantage.co/documentation/#daily) | Your key, US tickers in USD households only. | 5 / 25 |
| [Yahoo Finance](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) | Unofficial, no key. Requires prior permission for automated access. Use the Yahoo ticker, including its exchange suffix where applicable. | 10 / 200 |
| Custom | Operator-configured HTTPS service. Optional bearer token. | 20 / 800 |

Tiantian Fund takes priority for matching mainland funds. Global providers cover supported stocks, ETFs and funds. A custom provider can also quote other coded assets such as gold. Bank wealth products and USD investments sync only explicitly linked bank products or ChinaWealth share classes. Unofficial services can change or stop working. Use them only when authorized. Your account may have stricter limits.

Gold spot prices are cached for one minute. Other successful lookups are cached for 15 minutes. **Check again** on a delayed or failed quote requests a fresh price. Failed requests also count toward the quota. Sync processes up to 30 recent observations for Eastmoney funds, mainland ETFs, bank wealth products and ChinaWealth products, and up to five for other securities. It uses the units held on each quote date and ignores estimates, mismatched currencies, future dates and series with no price in the last ten days. Revised prices can update automatic entries. Editing an entry makes it manual. Manual values and deliberate deletions take priority. When a feed fails, the previous value and its date remain visible. Unconfirmed gaps are never spread across individual days.

**Keys and backups** — Use HTTPS outside localhost. The server encrypts keys entered in Settings with a separate file next to SQLite, normally `/data/family-finance.db.market.key`. The online SQLite backup excludes this file and any private `.env` settings for CMB and ChinaWealth. Store it separately with restricted access or replace the API keys in Settings after restoring. Back up and verify your ledger before upgrading.

**Custom integration** — Set `MARKET_CUSTOM_URL` to a trusted fixed HTTPS URL without a query, fragment or credentials and restart the server. The service receives GET parameters `symbol`, `exchange`, `currency` and `date` (latest allowed day). Return one [quote](./packages/shared/src/market-data.ts) or a JSON array like the following. Echo the requested identifiers, use the actual observation date and supply a positive decimal string with up to eight decimal places. The supported kinds are `close` and `nav`. The connection test requests `IBM` in your household currency.

```json
{"symbol":"IBM","exchange":"","currency":"USD","date":"2026-12-24","unitPrice":"123.45","kind":"close"}
```

## Docker Quick Start

For a fresh installation, use Docker Engine with a Compose plugin that supports `up --wait`. Docker Engine 28 or later is recommended. See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).

### Use a prebuilt image

Download the [standalone v1.8.1 Compose file](https://github.com/jeddygong/family-finance/releases/download/v1.8.1/docker-compose.yml) in a new directory. Docker selects the Linux AMD64 or ARM64 image automatically—Git and Node.js are not required.

```bash
mkdir family-finance && cd family-finance
curl -fL https://github.com/jeddygong/family-finance/releases/download/v1.8.1/docker-compose.yml -o docker-compose.yml
docker compose up -d --wait
docker compose ps
```

The versioned image is `ghcr.io/jeddygong/family-finance:1.8.1`. For offline environments, download the matching image archive, `docker-compose.yml`, and `SHA256SUMS` from the [release page](https://github.com/jeddygong/family-finance/releases/tag/v1.8.1). Verify checksums before loading (substitute `arm64` on ARM64 hosts):

```bash
sha256sum --check --ignore-missing SHA256SUMS
docker load -i family-finance-1.8.1-linux-amd64.tar.gz
docker compose up -d --no-build --pull never --wait
```

### Build from source

If you plan to customize the code, use the [repository Compose file](./docker-compose.yml):

```bash
git clone https://github.com/jeddygong/family-finance.git
cd family-finance
docker compose up -d --build --wait
```

### Create your household

Open [http://localhost:3000](http://localhost:3000) and complete the one-time setup to create your household and first administrator. On a remote server, finish setup over an SSH port forward before exposing the site publicly.

A single Fastify process serves both the web UI and API. By default, the port binds only to `127.0.0.1:3000`. Verify health with `curl -fsS http://127.0.0.1:3000/api/health`.

> **Existing installations:** Back up your database and confirm volume mappings before upgrading. If you use host directories, preserve your original `DATA_DIR_HOST`, `BACKUP_DIR_HOST`, and proxy configuration. If the setup screen opens unexpectedly, stop and check the Compose project name and mounts—do not initialize a second household.

### Configuration

Defaults work without an `.env` file. To customize settings, create `.env` next to `docker-compose.yml` using [.env.example](./.env.example) as a reference, then apply changes with `docker compose up -d --wait`.

| Setting | Default | Purpose |
| --- | --- | --- |
| `APP_BIND_PORT` | `3000` | Loopback port published on the host |
| `APP_ORIGIN` | `http://localhost:<host port>` | Browser origin (scheme, host, and port) used for CSRF checks |
| `COOKIE_SECURE` | `false` | Set to `true` when serving over HTTPS |
| `TRUST_PROXY` | `false` | Enable only behind a trusted reverse proxy that sets forwarded headers |
| `MARKET_CMB_AUTH_SN` | Unset | Private server authorization for CMB queries. Keep out of source control. |
| `MARKET_CHINAWEALTH_SIGN_KEY` | Unset | Private server signing key for ChinaWealth queries. |
| `DATA_DIR_HOST`, `BACKUP_DIR_HOST` | Named volumes | Optional absolute host paths writable by UID/GID `1000` |
| `BACKUP_RETENTION_DAYS` | `30` | Retention window for scheduled backup pruning |
| `LOG_LEVEL` | `warn` | Temporarily set to `info` for troubleshooting |

For HTTPS, point a reverse proxy (or Cloudflare Tunnel) to `http://127.0.0.1:3000` and configure `APP_ORIGIN` to match the browser URL:

```dotenv
APP_ORIGIN=https://ledger.example.org
COOKIE_SECURE=true
```

## Backups and Recovery

The SQLite database lives at `/data/family-finance.db` and backups live in `/backups`. Keep the [Compose project name](https://docs.docker.com/compose/how-tos/project-name/) consistent so recreated containers reuse the same volumes. **Never run `docker compose down -v` on a live ledger.**

### Back up

Run the online SQLite backup (`VACUUM INTO` + integrity verification) from your Compose directory and confirm `ok: true`:

```bash
docker compose exec -T app node dist/scripts/backup.js
```

Copy the generated file off the host and store an encrypted copy on another device:

```bash
mkdir -p "$HOME/ledger-backups"
chmod 700 "$HOME/ledger-backups"
docker compose cp app:/backups/family-finance-YYYYMMDD-HHMMSS.db "$HOME/ledger-backups/"
```

### Upgrade

[Back up](#back-up) and verify the database before upgrading. Upgrading from v1.8.0 to v1.8.1 requires no database migration or configuration changes.

Upgrades from before v1.8.0 add an optional bank link and saved product details to holdings. The new bank lookup switch defaults to off. Existing holdings are never automatically linked to a bank. Upgrades from before v1.7.2 also add an optional previous quote date to holding events. The next manual or scheduled sync checks for missing historical values and baselines. Upgrades from before v1.7.1 also add the gold price switch, which defaults to off. Upgrades from versions before v1.7.0 also add a bank sales code field and a local mapping table. Existing codes, registered share classes and provider settings are preserved. Earlier versions run pending migrations at startup. These assign USD to legacy USD wealth holdings and the household currency to other legacy positions. Keep the data volume and key file to preserve holdings, valuations and [market data settings](#daily-market-data).

- **Prebuilt image:** Update the image version in `docker-compose.yml` while keeping project name, volumes, and `.env` unchanged, then run `docker compose pull app && docker compose up -d --wait`.
- **Source build:**

```bash
git rev-parse HEAD
git pull --ff-only
docker compose up -d --build --wait
docker compose ps
```

### Test a restore

Verify a backup in an isolated Compose project on port `3080` without touching live volumes:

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

Inspect the restored household at [http://localhost:3080](http://localhost:3080), then stop the temporary project:

```bash
docker compose -p ledger-restore-1234567890 --env-file /dev/null -f docker-compose.yml stop
```

## Development

Requires **Node.js 22 LTS** and **pnpm 12.23.0**. Install from the repository root and start the backend and frontend servers in separate terminals:

```bash
npm install -g pnpm@12.23.0
pnpm install --frozen-lockfile

# Terminal 1
pnpm dev:server
# Terminal 2
pnpm dev:web
```

Open [http://localhost:5173](http://localhost:5173). Vite proxies `/api` to port `3000`. The development database defaults to `packages/server/data/family-finance.db` (see [server settings](./packages/server/.env.example)). The development server loads `packages/server/.env` if present. Process environment variables take precedence.

| Package | Responsibility |
| --- | --- |
| [packages/shared](./packages/shared) | TypeScript & Zod single source of truth: cent math, household dates, validation, CSV, and holding calculations |
| [packages/market](./packages/market) | Quote providers, response validation and ECB reference rates, bundled into the server |
| [packages/server](./packages/server) | Fastify, Drizzle ORM, better-sqlite3: sessions, permissions, migrations, and backups |
| [packages/web](./packages/web) | Vue 3, Vite, Pinia, Element Plus: bilingual desktop & mobile UI |

```bash
pnpm typecheck && pnpm test && pnpm build
pnpm --filter @family-finance/web build:demo
```

Preview the standalone browser demo locally with `pnpm --filter @family-finance/web dev --mode demo`. Pushes to `main` run [CI](./.github/workflows/ci.yml) and [publish the demo](./.github/workflows/pages.yml).

### Run directly with Node.js

After `pnpm build`, Fastify serves `packages/web/dist` directly:

```bash
cd packages/server
NODE_ENV=production APP_ORIGIN=http://localhost:3000 COOKIE_SECURE=false \
  DATABASE_PATH=./data/self-hosted.db node dist/index.js
```

## Contributing

Read the [contribution guide](./CONTRIBUTING.md) or [open an issue](https://github.com/jeddygong/family-finance/issues/new/choose). Please use fictional data in bug reports and screenshots. [Report security vulnerabilities privately](./SECURITY.md).
