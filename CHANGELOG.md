# Changelog

[All releases](https://github.com/jeddygong/family-finance/releases)

## v1.8.1 — 2026-12-31

### Test market data connections with your own product codes

- Administrators of CNY households can open **Settings → Market Data → Mainland China** and select **Test connection** for an enabled source. The dialog supports English and Simplified Chinese on desktop and mobile.
- For Tiantian Fund / Eastmoney, select Fund, A-share or ETF and enter a six-digit code to see the latest published NAV or closing price and its date.
- Choose China Merchants Bank or ICBC and enter the bank's sales code to see product details and the latest published NAV when available. The test contacts only the selected bank. China Merchants Bank requires `MARKET_CMB_AUTH_SN` on the server.
- For ChinaWealth, enter the registration code and select CNY or USD. The dialog fetches the NAV automatically for a single share class. If several classes are available, choose the one you hold.
- Each test requests fresh data and counts toward the source's quota. ChinaWealth counts share discovery and NAV retrieval separately. Tests leave holdings and saved valuations unchanged. Gold and global providers keep their sample tests.

**Upgrade** — Back up and verify the database first. Upgrading from v1.8.0 requires no database migration or configuration changes. Keep your existing data volume, key files and provider settings.

**Installation** — The single-container Compose file uses `ghcr.io/jeddygong/family-finance:1.8.1` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.8.1/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.8.1/README.zh-CN.md)

## v1.8.0 — 2026-12-31

### Bank product lookups and saved product details

- CNY households can look up CNY and USD wealth products by selecting ICBC or China Merchants Bank and entering the bank's sales code. Administrators can enable bank lookups independently of ChinaWealth. ICBC requires no key. CMB requires private server configuration through `MARKET_CMB_AUTH_SN`. Only enable these unofficial sources with permission.
- Save the bank's product name, registration code, issuer, currency, risk level, investment style, share codes and dated unit NAV with the holding. The fields available vary by product. If ChinaWealth is enabled, it can supply the share list for a valid registration code.
- Open **Product details** from the holdings list or holding page, even with quotes turned off. Search by bank product name, registration code, issuer or selected share code. Both desktop and mobile support English and Simplified Chinese.
- Manual and daily sync update the published NAV for linked holdings with recorded units. A corrected NAV survives edits from an older form. Manual valuations and custom holding names are preserved.
- CMB and ICBC share a local request budget. A remote rate limit pauses only the affected bank. If a lookup fails, saved details remain available.

**Upgrade** — Back up and verify the database first. Startup adds a bank lookup switch and optional bank links and product details. The switch defaults to off. Existing holdings retain their codes, valuations and transaction history. To add details to an older holding, edit it, check its sales code with the bank and save. Keep your existing data volume and key files.

**Installation** — The single-container Compose file uses `ghcr.io/jeddygong/family-finance:1.8.0` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.8.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.8.0/README.zh-CN.md)

## v1.7.2 — 2026-12-31

### Historical prices and daily returns

- Manual and scheduled sync can fill missing gold prices from up to 30 recent XAUS sessions. Only completed spot sessions are eligible. Conversions use dated ECB reference rates. Saved gold valuations take priority over historical closes.
- Eastmoney funds and mainland ETFs, along with ChinaWealth bank products, now use up to 30 recent observations per lookup. Consecutive trading or disclosure dates confirmed by the same source can establish a daily return across breaks of up to ten days. Results count on the quote date.
- A historical price that would invalidate a later redemption is skipped so other valid prices can still be recorded.
- Holding details, lists and calendars distinguish a pending daily gain from an actual zero. Earlier results and period gains show their dates separately in English and Simplified Chinese, including on mobile.
- Switching directly between holding details reloads the selected holding and its returns.

**Upgrade** — Back up and verify the database first. Startup adds an optional previous quote date to holding events. Existing valuations, manual entries, deletions and provider settings are preserved. The next eligible sync can establish missing baselines without re-entering holdings. Keep the same container configuration, data volume and key files.

**Installation** — The attached Compose file uses `ghcr.io/jeddygong/family-finance:1.7.2` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.7.2/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.7.2/README.zh-CN.md)

## v1.7.1 — 2026-12-31

### Gold prices, USD bank products and holding edits

- Administrators can enable XAUS gold prices in Market Data. For gold in the household currency, enter the weight in grams to use the spot price per gram. No API key or product code is required. Bank buyback prices may differ.
- CNY households with ChinaWealth enabled can link USD bank products by registration code and USD share class. Sync converts the USD valuation using the ECB rate for the NAV date or the most recent rate up to seven days earlier. If no rate is available, the last valuation stays in place.
- Create and edit forms now offer the same product types. Switching a holding to USD Investment preserves past transactions and account balances. Future entries use USD even if the product type changes again.
- Save a bank sales code without removing the registration code. Sharing the mapping with the household is optional. The holdings list shows both codes for bank products and the product code for other holdings.
- Desktop content now spans up to 1,400 px. Updated forms and lists support narrow screens in English and Simplified Chinese.

**Upgrade** — Back up and verify the database first. Startup adds the gold price switch, off by default for both new and existing households. Existing holdings, valuations and provider settings are preserved. Keep the same single container, data volume and key files.

**Installation** — The attached Compose file uses `ghcr.io/jeddygong/family-finance:1.7.1` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.7.1/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.7.1/README.zh-CN.md)

## v1.7.0 — 2026-12-31

### Portfolio returns, account totals and market updates

- Review gains for today, yesterday, this month and this year. Browse monthly gains and open a day to see each holding’s contribution. The calendar marks partial results and multi-day changes.
- Bank, cash and wallet cards show the cash balance, the market value of linked holdings and their combined value. Household assets still count each holding once.
- Compare valuation dates, provider price dates and sync times. Retry eligible failures for the selected member. Verification prompts and upstream access limits pause the affected source for one hour.
- ChinaWealth and Tiantian Fund / Eastmoney each have a local limit of 500 requests per rolling 24 hours. Their per-minute limits remain 4 and 10 respectively.
- Save bank sales codes separately from registration and share class codes. Confirm local suggestions by distributor, search holdings by code and manage saved links through JSON import and export.
- English and Simplified Chinese layouts support narrow screens. The demo uses sample data.

**Upgrade** — Back up and verify the database first. Startup adds an empty sales code field and a household mapping table. Existing holdings, prices, account balances and provider settings are preserved. The same single container, data volume and key files are used.

**Installation** — The attached Compose file uses `ghcr.io/jeddygong/family-finance:1.7.0` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.7.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.7.0/README.zh-CN.md)

## v1.6.0 — 2026-12-30

### Market data and exchange rates in one workspace package

- Six quote providers and ECB reference rates now live in `@family-finance/market`. The server bundles them into the same `app` container. Ports, volumes and the 512 MiB memory limit are unchanged.
- Market Data settings group mainland and global sources separately. Administrators can sync linked holdings directly from settings, pause daily sync and check the scheduled time and last attempt in the household time zone. Controls, quotas and connection results adapt to narrow screens in English and Simplified Chinese.
- CNY households can optionally link a bank product by registration and share class, preview its unit NAV and sync by publication date. ChinaWealth requires a private server signing key and permission for automated access. Existing bank products remain manual until explicitly linked.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.6.0/README.md#back-up) before upgrading. Startup adds a blank registration code and a disabled ChinaWealth switch. To use the new source, update the Compose file and configure `MARKET_CHINAWEALTH_SIGN_KEY` on the server. Keep your data volume and existing market key file. Holdings, price history, provider settings and cached quotes are preserved.

**Installation** — The attached Compose file uses `ghcr.io/jeddygong/family-finance:1.6.0` on Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.6.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.6.0/README.zh-CN.md)

## v1.5.5 — 2026-12-30

### Multi-currency holdings and position editing

- Choose a currency for a holding and see foreign-currency badges and values alongside totals in the household currency. USD wealth products use USD. Reference exchange rates can be fetched or entered manually; recorded valuations use their saved rate.
- Enter foreign valuations as a total value or as units multiplied by unit price, including in batch updates. Initial purchase costs and fees may be recorded in the household currency or the product currency using the purchase exchange rate.
- Edit first purchase and maturity dates, holding units and eligible top-up details. The holdings list shows units, and batch valuation inputs are aligned.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.5.5/README.md#back-up) before upgrading. The database migration runs automatically: existing USD wealth holdings are assigned USD, and other holdings retain the household currency. Preserve the backup for recovery.

**API** — Authenticated clients can request a reference rate with `GET /api/holdings/fx-rate?from=<currency>`. Holding creation accepts `currency` and `initialAmountCurrency`. Existing USD-named settlement fields remain in use for foreign currencies.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.5` supports Linux AMD64 and ARM64. For offline installation, verify the archive for your architecture against `SHA256SUMS` before loading it.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.5/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.5/README.zh-CN.md)

## v1.5.4 — 2026-12-30

### Holding gain charts, fund NAV previews and price refreshes

- See the first purchase date in the holdings list. Sort daily or cumulative gains by amount in either direction. Sorting by daily gain keeps missing values at the end.
- Open **Gain history** in a holding to review daily, weekly, monthly, yearly or cumulative gains. Daily bars require consecutive closing values. When a gain spans a period boundary and cannot be split, it still counts toward the total.
- In a CNY household with China market data enabled, enter a six-digit mainland fund code to preview the fund name, latest confirmed net asset value (NAV) and its date. Enter your confirmed units to use the NAV. A price from before the first purchase is shown for reference only.
- Each holding shows whether you can update its price, retry a delayed or failed lookup, add missing units or enter a gain manually. Refreshing a linked holding updates its gain and chart. A failed lookup preserves the last valuation.
- Select **Refresh prices** beside the owner filter to refresh linked positions you can edit for one owner or all members. Administrators can open **Market Data** next to **Institutions**. The public demo uses sample data and keeps live lookups disabled.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.5.4/README.md#back-up) before upgrading. No schema migration is required from v1.5.3. Existing holdings and market data settings are preserved.

**API** — Signed-in members can call `POST /api/market/fund-preview` with a six-digit `symbol` and optional `exchange` (blank or `CN`). A successful preview returns `symbol`, `name`, `unitPrice` and `date` without creating a holding. When creating a fund with `POST /api/holdings`, pass `initialValuationOn` with `initialUnitPrice` to record the NAV on its actual date. The date must fall between the first purchase and today, inclusive.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.4` supports Linux AMD64 and ARM64. For offline installation, verify the archive for your architecture against `SHA256SUMS` before loading it.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.4/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.4/README.zh-CN.md)

## v1.5.3 — 2026-12-30

### Portfolio filters, daily gain entry and safer purchase recording

- Adding an investment now defaults to **Existing holding**. Choose a default account for future transactions without deducting the original purchase again. For new purchases and top-ups, review the cost including fees and confirm if the payment would make the balance negative.
- Open the holdings list from the market value, cumulative gain, purchases or alerts card. The list shows owners and institutions in separate columns. Combine owner, product type, institution and status filters. **Topped up** includes active positions with an additional purchase still on record.
- Enter the full day's gain or loss to update a holding’s market value. Supply yesterday’s closing value if missing. Saving again replaces the day's result and leaves cash balances unchanged. Enter USD gains in dollars and review the CNY return including exchange rate changes.
- Select a member at the top of the overview, holdings or daily ledger. Assets, returns, alerts and manual quote refreshes follow the owner. Income, expenses and ledger CSV exports follow the person who recorded the entry.
- Press **Esc** to close the topmost dialog or dropdown. Unsaved ledger entries still require confirmation.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.5.3/README.md#back-up) before upgrading. No schema migration is required from v1.5.2. The new purchase defaults apply to new entries only. Existing transactions and account links stay unchanged.

**API** — Use `PUT /api/holdings/:id/daily-gain` with `version`, `today` and a signed decimal string in `gain`. Provide `previousValue` when yesterday’s close is missing. USD holdings also need `usdCnyRate` and, when supplying yesterday’s close, `previousRate`. Holding summaries include `hasBuyMore`. The holdings overview, performance and ledger CSV endpoints accept a `memberId` query parameter. Manual market sync accepts `memberId` in the request body.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.3` supports Linux AMD64 and ARM64. For offline installation, verify the archive for your architecture against `SHA256SUMS` before loading it.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.3/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.3/README.zh-CN.md)

## v1.5.2 — 2026-12-29

### Bank wealth products, USD investments, gold and exchange selection

- Record bank wealth products separately from money market funds and fixed deposits. Manually enter the total value or units and unit price. Product codes stay out of all price feeds.
- CNY households can record USD investments with a dated ECB reference rate or a manually entered rate. The form previews CNY equivalents. Each event stores the original USD amounts and rate alongside the CNY accounting amounts.
- Track gold by total value or by weight in grams and price per gram. Purchases, sales, valuation history and batch updates show the weight. Gold has its own allocation in the holdings chart.
- Compare daily and cumulative gains and returns for each holding on desktop and mobile. A dash distinguishes missing daily data from a confirmed zero gain.
- Search optional markets by name or code when adding or editing stocks, ETFs and funds. Suggestions prioritize the household currency and accept custom codes. The form explains whether a configured source can try a lookup before asking for units.
- English and Simplified Chinese forms support narrow mobile screens, including the date picker.

**Upgrade** — [Back up the database](https://github.com/jeddygong/family-finance/blob/v1.5.2/README.md#back-up) before starting the new version. The automatic migration supports v1.0 through v1.5.1. Existing classifications, market codes, valuations, account links and transactions are preserved. Use **Edit Info** to reclassify existing bank products.

**API** — Holding creation and updates accept `type: "bank_wealth"` and `type: "gold"`. Create a USD holding with `type: "usd_wealth"` and `usdCnyRate` (CNY per USD, decimal string, up to eight decimal places). Enter amounts and fees in USD on those holdings, including batch valuations. Supply `valuationUsdCnyRate` to override the purchase rate for an initial valuation. The server reports `amountCents` and `feeCents` in CNY, and `usdAmountCents` and `usdFeeCents` in USD. The latest reference rate is available at `GET /api/holdings/usd-cny-rate` in CNY households. For gold, quantities are grams and unit prices are per gram in the household currency. Authenticated members can read `chinaEnabled`, `globalProvider` and `autoSync` from `GET /api/market/capabilities` without access to credentials or admin settings.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.2` supports Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.2/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.2/README.zh-CN.md)

## v1.5.1 — 2026-12-29

### Default accounts for holdings

- Choose an optional default account when recording an existing holding, even if it was bought before the account's opening date. A prompt offers to switch to this mode when the purchase predates all eligible accounts.
- New purchases use the paying account as the default. Additional purchases, redemptions and cash dividends suggest the default when eligible. Override it for a single transaction, or change or clear it in the holding details without rewriting past payments.
- Account details show open linked holdings, their gains and the combined value of the account and holdings. Household assets count each holding once.
- Edit the opening date of an active account up to its first transaction or today, whichever comes first. These changes support English and Simplified Chinese on desktop and mobile.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.5.1/README.md#back-up) before starting the new version. The automatic migration supports v1.0 through v1.5.0. Only an explicitly linked initial purchase supplies a default. No account balances, transactions, fees or investment events are rewritten.

**API** — `POST /api/holdings` and `PATCH /api/holdings/:id` accept an optional `defaultAccountId`. Send `null` to clear it. Actual cash movements still require an explicit `accountId`. For an existing position use `funding: "historical"` and omit the payment account. Account details include `linkedHoldings`. Account updates accept `openedOn`.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.1` supports Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.1/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.1/README.zh-CN.md)

## v1.5.0 — 2026-12-29

### Investment transactions and account reconciliation

- Pay for purchases from a bank, wallet or cash account belonging to the holder. Receive partial or full redemption proceeds and cash dividends in an eligible account. Fees affect balances and returns once. These flows stay out of daily income and expenses.
- Reinvest dividends directly in a holding. When tracking units, enter the additional units to update later price-based valuations. Editing, deleting or restoring events recalculates affected balances and net worth history.
- Review account activity with balances before and after each entry, filter by date or type, open the linked holding and export the selected rows as CSV. Reconcile a statement against the balance at the end of the selected day.
- The opening balance field now starts empty. Enter the amount directly or type zero for a new account with no funds.
- The forms, history and CSV support English and Simplified Chinese. The read-only sample holdings illustrate a purchase with a fee and a cash dividend.

**Upgrade** — [Back up and verify the database](https://github.com/jeddygong/family-finance/blob/v1.5.0/README.md#back-up) before upgrading. Startup migrates v1.0–v1.4 databases automatically. Existing investment events keep zero fees and no account links. Use **Existing holding** or **Backfill** for trades already reflected in your current balance. Linking an event covered by a previous manual adjustment would count it twice.

**API change** — New purchases, redemptions and cash dividends require `accountId` unless explicitly recorded with `funding: "historical"`. Supply `fee` in the household currency, separately from the gross amount. Reinvest with `reinvest: true` and omit the account. Valuations remain independent of cash. Send the same optional UUID in `id` when retrying a holding or event creation. Reusing that ID with different details returns HTTP 409.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.5.0` supports Linux AMD64 and ARM64. For offline installation, download the archive for your architecture and verify it against `SHA256SUMS`.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.5.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.5.0/README.zh-CN.md)

## v1.4.0 — 2026-12-29

### Household assets and net worth

- The overview shows total assets, investments, available cash and net worth. Explore the asset, holding and expense charts, compare month-end balances, filter by member, hide amounts or export an overview CSV.
- Track bank accounts, cash, wallets, credit cards, loans and other assets in the household currency. Record transfers and balance adjustments separately from income and expenses.
- Select an account for each new income or expense entry. Editing, deleting or restoring a linked entry recalculates balances and the net worth trend. The overview also shows recent transactions, maturities and market sync errors.
- The new views support English and Simplified Chinese on desktop and mobile.

**Upgrade** — [Back up and verify your database](https://github.com/jeddygong/family-finance/blob/v1.4.0/README.md#back-up) before upgrading. Startup migrates v1.0–v1.3 data automatically. Existing entries and CSV imports stay unlinked. Add opening balances under Accounts, excluding positions already tracked in Holdings. Purchases and redemptions still require a separate cash adjustment.

**API change** — Clients creating entries with `POST /api/transactions` must supply a valid `accountId`. You can still edit existing unlinked entries.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.4.0` supports Linux AMD64 and ARM64. Offline image archives and SHA-256 checksums are attached.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.4.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.4.0/README.zh-CN.md)

## v1.3.0 — 2026-12-28

### Optional daily market data

- Choose gain colors at setup. No API key is required. Both market connections start off, including on upgrade.
- Administrators can enable Tiantian Fund / Eastmoney for CNY funds, A shares and ETFs. Global providers include Twelve Data, Alpha Vantage, Yahoo Finance and a trusted custom endpoint. Test access before saving a key.
- Link holdings by code and units. Daily sync and manual refresh use dated closing prices or NAVs. The server caches responses, shares quotas across requests and preserves manual valuations and the last good price on failure.
- Saved API keys are encrypted. When moving the ledger to another server, keep the separate key file safe or re-enter the keys after restoring the database.

**Provider availability** — We verified Twelve Data and Alpha Vantage with their public demo credentials. Tests for the unofficial Eastmoney and Yahoo Finance connections used simulated responses. Enable these connections only if you have permission for automated access.

**Upgrade** — [Back up and verify your SQLite database](https://github.com/jeddygong/family-finance/blob/v1.3.0/README.md#back-up) before starting v1.3.0. The migration runs automatically and preserves existing holdings. To enable daily prices, open **Settings → Market Data** and review your product codes and units.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.3.0` supports Linux AMD64 and ARM64. Offline archives and SHA-256 checksums are attached.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.3.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.3.0/README.zh-CN.md)

## v1.2.0 — 2026-12-28

### Holding valuations and returns

- Keep entering total market values, or track units and enter prices or NAVs. Optionally record a product code and market. Existing holdings keep their amounts and history.
- Update up to 100 active holdings in one transaction. Historical prices use the units held on the valuation date. Changes to earlier trades recalculate later price-based values.
- Record cash dividends and review gains after purchases and redemptions. The calendar distinguishes daily gains, gaps and partial coverage. View cumulative gains for one holding or the whole household, including settled positions.
- Add a shared `MarketDataProvider` contract for future integrations. All valuations still come from manual input. No external service or API key is required.

**Upgrade** — [Back up and verify your SQLite database](https://github.com/jeddygong/family-finance/blob/v1.2.0/README.md#back-up) before starting v1.2.0. The migration runs automatically. Existing holdings retain their history and can continue using manual totals.

**New installation** — Download the attached `docker-compose.yml` into an empty directory and run `docker compose up -d --wait`. The image `ghcr.io/jeddygong/family-finance:1.2.0` supports Linux AMD64 and ARM64. The release also includes offline image archives and SHA-256 checksums.

[English guide](https://github.com/jeddygong/family-finance/blob/v1.2.0/README.md) · [中文指南](https://github.com/jeddygong/family-finance/blob/v1.2.0/README.zh-CN.md)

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
