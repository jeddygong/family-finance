# @family-finance/market

[中文开发说明](#中文开发说明)

The Node server imports the [public entry point](./src/index.ts) and bundles this private workspace package into `dist/index.js`. The existing `app` container runs one server process. The package has no listener, port or separate start command. The web app only needs [shared contracts](../shared/src/market-data.ts).

Run these commands from the repository root. For the settings UI, run `pnpm dev:web` alongside `pnpm dev:server`.

```sh
pnpm dev:server                                 # Run the API and market scheduler
pnpm --filter @family-finance/market test        # Run offline provider tests once
pnpm --filter @family-finance/market test:watch  # Rerun tests while editing adapters
```

| File | Responsibility |
| --- | --- |
| [quotes.ts](./src/quotes.ts) | Define provider limits and test symbols, normalize instrument identifiers, reject stale quotes and order prices by date. Eastmoney funds, mainland ETFs, bank wealth products and ChinaWealth products use up to 30 observations. Other securities use up to five. Only adjacent valid prices from the same response can establish a previous quote date. |
| [providers](./src/providers) | Map identifiers, verify currencies and parse each provider's response. |
| [http.ts](./src/http.ts) and [provider.ts](./src/provider.ts) | Limit response sizes and request duration, validate prices and normalize failures. |
| [fx/ecb.ts](./src/fx/ecb.ts) | Get dated reference rates and share one ECB table across currency pairs. |
| [Server market module](../server/src/modules/market) | Check permissions, manage credentials, enforce quotas, cache quotes, schedule refreshes and write valuations. |

Tests use local fixtures. Keep provider requests independent of holdings, balances, account names and user data.

### Gold

The [XAUS adapter](./src/providers/xaus.ts) requests the [spot price](https://xaus.com/api/) in the household currency per gram. All eligible gold holdings share the same `XAU` / `GRAM` identity. The server maps the observation timestamp to the household date locally and caches the result for one minute. The adapter rejects stale gold or conversion rates, mismatched units or currencies, and prices older than 15 minutes. Coded custom feeds keep priority.

After a successful spot lookup, the server can request up to 30 daily historical observations separately. It skips unfinished sessions, pre-spot futures and dates with a saved valuation or deletion. Historical USD prices per troy ounce are converted to grams using dated ECB rates for non-USD households. Spot and history requests share the XAUS quota and have separate caches.

### Bank wealth products

The [bank adapters](./src/providers/banks) support CNY and USD products in CNY households. The switch defaults to off. When enabled, new ICBC and China Merchants Bank (CMB) holdings require the distributor's sales code. Only explicitly linked holdings sync. The `banks` provider maps `salesCode` to `request.symbol` and `bankProvider` (`icbc` or `cmb`) to `request.exchange`. Both banks share the server limit of 8 queries per minute and 500 per rolling 24 hours.

The selected bank receives the sales code. If ChinaWealth is enabled separately and the bank returns a registration code, the preview can send that registration to ChinaWealth to check share classes. This uses the ChinaWealth quota and leaves the bank NAV unchanged. These unofficial endpoints can change or omit products and fields.

The [adapter registry](./src/providers/banks/index.ts) implements both product previews and daily NAVs. Each bank has its own client and response schemas. [Normalization](./src/providers/banks/normalize.ts) checks dates, exact decimal values and registration codes. Requests share a local quota. A one-hour pause following an upstream restriction applies only to the bank that issued it.

For ICBC previews, only a uniquely matched product table can provide registration and share information. A product name alone cannot establish the currency. For refreshes, an existing holding can supply a missing currency. Conflicting currency evidence stops valuation. Refreshes skip disclosure PDFs.

**Live checks** use the [development CLI](./scripts/lookup-bank.ts) from the repository root. It queries the selected bank directly, outside server caching, quotas and ChinaWealth enrichment. It does not read or write the ledger. Run only with authorization. ICBC needs no key. For CMB, keep `MARKET_CMB_AUTH_SN` in the private server environment. Use `--env-file=../../.env` for the Compose configuration. Paths are relative to the market workspace. Never commit credentials.

```sh
pnpm --filter @family-finance/market lookup-bank icbc 23GS8689 --json
pnpm --filter @family-finance/market exec node --env-file=../server/.env --import tsx scripts/lookup-bank.ts cmb ZYD3202A --json
```

Use `--history --json` for paginated ICBC history. The CLI orders records by disclosure date and limits history to 32 pages. To add a bank, implement [BankAdapter](./src/providers/banks/types.ts), register the bank and its recognized institution names in the shared package, update the registry and add [offline tests](./test/banks).

### ChinaWealth

[previewChinaWealth](./src/providers/chinawealth.ts) looks up a registration code and returns the product name and available classes. For a ChinaWealth link, `chinaWealthRegCode` stores the registration and `symbol` stores the selected share class. `quoteIdentity` maps that pair to `request.symbol` and `request.exchange` so both identifiers participate in caching and deduplication.

The [client](./src/providers/chinawealth-client.ts) uses a short-lived session per query. Only enable this unofficial source with authorization for automated access. Set `MARKET_CHINAWEALTH_SIGN_KEY` privately on the server. Each product or NAV lookup uses a separate quota unit. The adapter checks the registration, share class, requested currency (CNY or USD), actual NAV date and `shareNetVal` on every observation. It never substitutes the default class, accumulated NAV or yield.

## 中文开发说明

这个包随后端打包到 `dist/index.js`，在同一个 `app` 容器、同一个 Node 进程内运行，无需独立的端口或启动命令。后端通过 [index.ts](./src/index.ts) 调用，前端只使用 [shared 中的公共类型](../shared/src/market-data.ts)。

在仓库根目录执行以下命令。调试设置页时，另开终端运行 `pnpm dev:web`。

```sh
pnpm dev:server                                 # 启动后端和行情调度任务
pnpm --filter @family-finance/market test        # 单独运行行情模块离线测试
pnpm --filter @family-finance/market test:watch  # 修改行情源时自动重跑测试
```

- [providers](./src/providers) 按行情源拆分请求和解析逻辑。[quotes.ts](./src/quotes.ts) 集中定义各行情源的请求限额和测试标的，统一处理产品标识、报价时效、去重和排序，天天基金、东方财富场内 ETF、银行理财和中国理财网最多处理最近 30 条，其他证券最多 5 条。仅同批相邻有效报价可建立上次报价日期。
- [http.ts](./src/http.ts) 和 [provider.ts](./src/provider.ts) 统一限制响应大小和请求时长、校验价格及处理错误。[fx/ecb.ts](./src/fx/ecb.ts) 负责欧洲央行汇率。
- [后端行情模块](../server/src/modules/market) 保留权限、密钥、限额、报价缓存、同步任务和入账逻辑。请求中不要传入账户、持仓数量、余额或用户信息。

### 黄金

[XAUS 适配器](./src/providers/xaus.ts)按家庭币种请求[每克黄金现货参考价](https://xaus.com/api/)。符合条件的黄金持仓共用 `XAU` / `GRAM` 标识，服务端在本地按家庭时区确定报价日期，缓存 1 分钟。若行情源标记金价或所用汇率过期、单位或币种不符，或报价时间超过 15 分钟，系统会拒绝该报价。已启用自定义行情源且填写了代码的黄金持仓继续走自定义源。

成功获取现货报价后，服务端可另查最近 30 条日线，跳过未收盘的交易时段、早期的期货数据和已有估值或已删除的日期。历史行情按美元每金衡盎司换算到每克，非美元账本使用对应日期的欧洲央行参考汇率。现货和历史请求分别缓存，共用 XAUS 请求额度。

### 银行理财

[银行适配器](./src/providers/banks)支持人民币账本中以人民币或美元计价的理财产品，默认关闭。启用后，新增工商银行或招商银行持仓时必填销售代码。只有主动关联的持仓才会同步。`banks` 将销售代码 `salesCode` 映射到 `request.symbol`，将销售银行 `bankProvider`（`icbc` 或 `cmb`）映射到 `request.exchange`。两家银行共用服务端额度，每分钟 8 次，过去 24 小时 500 次。

查询时向所选银行发送销售代码。若同时开启中国理财网且银行返回登记编码，预览时会用该编码向中国理财网补查子份额列表，使用中国理财网的独立额度，净值仍取自所选银行。银行网页接口可能变更，部分产品或字段可能缺失。

[银行注册表](./src/providers/banks/index.ts)统一处理产品预览和净值同步。各银行单独维护请求客户端和响应结构，[公共校验](./src/providers/banks/normalize.ts)负责日期、定点小数和登记编码。两家银行共用本地查询额度。一家银行触发远端访问限制后，只有该银行暂停一小时。

工行预览只采纳唯一匹配的产品表格，不跨产品或页面拼接登记编码和子份额。产品名称不能单独证明计价币种。同步时若银行缺少币种字段，可以沿用已关联持仓的币种。币种冲突时停止估值。日常同步跳过披露报告下载。

**命令行实测**使用[开发工具](./scripts/lookup-bank.ts)直接查询所选银行，不读写账本，不使用应用缓存、请求额度或中国理财网补查。请仅在获得授权后从仓库根目录运行。工行免 Key。招行需在私有服务端配置中设置 `MARKET_CMB_AUTH_SN`。命令中的文件路径相对于行情包。使用 Compose 旁的配置文件时请改用 `--env-file=../../.env`。请勿提交凭据。

```sh
pnpm --filter @family-finance/market lookup-bank icbc 23GS8689 --json
pnpm --filter @family-finance/market exec node --env-file=../server/.env --import tsx scripts/lookup-bank.ts cmb ZYD3202A --json
```

工行追加 `--history --json` 可按披露日期倒序输出历史明细，最多 32 页。接入其他银行时，实现 [BankAdapter](./src/providers/banks/types.ts)，在共享包中声明银行及机构别名，更新银行注册表并添加[离线测试](./test/banks)。

### 中国理财网

[previewChinaWealth](./src/providers/chinawealth.ts) 通过登记编码查询产品名称和子份额列表。关联中国理财网时，`chinaWealthRegCode` 保存登记编码，`symbol` 保存确认的子份额代码。`quoteIdentity` 将两者映射到行情请求的 `symbol` 和 `exchange`，缓存和去重同时匹配两个标识。

[客户端](./src/providers/chinawealth-client.ts) 每次查询使用独立的临时会话。仅在获得自动访问授权时启用此非官方接口，在服务端私下配置 `MARKET_CHINAWEALTH_SIGN_KEY`。产品查询和净值查询各占用一次额度。逐条核对登记编码、子份额代码、请求币种（人民币或美元）、净值日期和单位净值 `shareNetVal`。默认份额、累计净值和收益率均不能替代所选份额的单位净值。
