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
| [quotes.ts](./src/quotes.ts) | Define provider limits and test symbols, normalize instrument identifiers, reject stale quotes and order prices by date. Eastmoney funds, mainland ETFs and ChinaWealth products use up to 30 observations. Other securities use up to five. Only adjacent valid prices from the same response can establish a previous quote date. |
| [providers](./src/providers) | Map identifiers, verify currencies and parse each provider's response. |
| [http.ts](./src/http.ts) and [provider.ts](./src/provider.ts) | Limit response sizes and request duration, validate prices and normalize failures. |
| [fx/ecb.ts](./src/fx/ecb.ts) | Get dated reference rates and share one ECB table across currency pairs. |
| [Server market module](../server/src/modules/market) | Check permissions, manage credentials, enforce quotas, cache quotes, schedule refreshes and write valuations. |

Tests use local fixtures. Keep provider requests independent of holdings, balances, account names and user data.

### Gold

The [XAUS adapter](./src/providers/xaus.ts) requests the [spot price](https://xaus.com/api/) in the household currency per gram. All eligible gold holdings share the same `XAU` / `GRAM` identity. The server maps the observation timestamp to the household date locally and caches the result for one minute. The adapter rejects stale gold or conversion rates, mismatched units or currencies, and prices older than 15 minutes. Coded custom feeds keep priority.

After a successful spot lookup, the server can request up to 30 daily historical observations separately. It skips unfinished sessions, pre-spot futures and dates with a saved valuation or deletion. Historical USD prices per troy ounce are converted to grams using dated ECB rates for non-USD households. Spot and history requests share the XAUS quota and have separate caches.

### ChinaWealth

[previewChinaWealth](./src/providers/chinawealth.ts) looks up a registration code and returns the product name and available classes. For a bank holding, `chinaWealthRegCode` stores the registration and `symbol` stores the selected share class. `quoteIdentity` maps that pair to `request.symbol` and `request.exchange` so both identifiers participate in caching and deduplication.

The [client](./src/providers/chinawealth-client.ts) uses a short-lived session per query. Only enable this unofficial source with authorization for automated access. Set `MARKET_CHINAWEALTH_SIGN_KEY` privately on the server. Each product or NAV lookup uses a separate quota unit. The adapter checks the registration, share class, requested currency (CNY or USD), actual NAV date and `shareNetVal` on every observation. It never substitutes the default class, accumulated NAV or yield.

## 中文开发说明

这个包随后端打包到 `dist/index.js`，在同一个 `app` 容器、同一个 Node 进程内运行，无需独立的端口或启动命令。后端通过 [index.ts](./src/index.ts) 调用，前端只使用 [shared 中的公共类型](../shared/src/market-data.ts)。

在仓库根目录执行以下命令。调试设置页时，另开终端运行 `pnpm dev:web`。

```sh
pnpm dev:server                                 # 启动后端和行情调度任务
pnpm --filter @family-finance/market test        # 单独运行行情模块离线测试
pnpm --filter @family-finance/market test:watch  # 修改行情源时自动重跑测试
```

- [providers](./src/providers) 按行情源拆分请求和解析逻辑。[quotes.ts](./src/quotes.ts) 集中定义各行情源的请求限额和测试标的，统一处理产品标识、报价时效、去重和排序，天天基金、东方财富场内 ETF 和中国理财网最多处理最近 30 条，其他证券最多 5 条。仅同批相邻有效报价可建立上次报价日期。
- [http.ts](./src/http.ts) 和 [provider.ts](./src/provider.ts) 统一限制响应大小和请求时长、校验价格及处理错误。[fx/ecb.ts](./src/fx/ecb.ts) 负责欧洲央行汇率。
- [后端行情模块](../server/src/modules/market) 保留权限、密钥、限额、报价缓存、同步任务和入账逻辑。请求中不要传入账户、持仓数量、余额或用户信息。

### 黄金

[XAUS 适配器](./src/providers/xaus.ts)按家庭币种请求[每克黄金现货参考价](https://xaus.com/api/)。符合条件的黄金持仓共用 `XAU` / `GRAM` 标识，服务端在本地按家庭时区确定报价日期，缓存 1 分钟。若行情源标记金价或所用汇率过期、单位或币种不符，或报价时间超过 15 分钟，系统会拒绝该报价。已启用自定义行情源且填写了代码的黄金持仓继续走自定义源。

成功获取现货报价后，服务端可另查最近 30 条日线，跳过未收盘的交易时段、早期的期货数据和已有估值或已删除的日期。历史行情按美元每金衡盎司换算到每克，非美元账本使用对应日期的欧洲央行参考汇率。现货和历史请求分别缓存，共用 XAUS 请求额度。

### 中国理财网

[previewChinaWealth](./src/providers/chinawealth.ts) 通过登记编码查询产品名称和子份额列表。银行理财的 `chinaWealthRegCode` 保存登记编码，`symbol` 保存确认的子份额代码。`quoteIdentity` 将两者映射到行情请求的 `symbol` 和 `exchange`，缓存和去重同时匹配两个标识。

[客户端](./src/providers/chinawealth-client.ts) 每次查询使用独立的临时会话。仅在获得自动访问授权时启用此非官方接口，在服务端私下配置 `MARKET_CHINAWEALTH_SIGN_KEY`。产品查询和净值查询各占用一次额度。逐条核对登记编码、子份额代码、请求币种（人民币或美元）、净值日期和单位净值 `shareNetVal`。默认份额、累计净值和收益率均不能替代所选份额的单位净值。
