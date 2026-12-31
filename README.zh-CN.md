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

[![财务总览，展示总资产、持仓、支出构成和净资产趋势](./docs/screenshots/overview-zh-CN.png)](https://jeddygong.github.io/family-finance/)

**[试记一笔](https://jeddygong.github.io/family-finance/#/ledger)**，然后到[月报](https://jeddygong.github.io/family-finance/#/month)查看支出占比。演示和截图均使用虚构数据。试玩修改仅保留在当前页面，刷新后重置，请勿输入真实账单或密码。

[Docker 快速开始](#docker-快速开始) · [备份与恢复](#备份更新与恢复) · [本地开发](#本地开发) · [参与贡献](./CONTRIBUTING.md) · [MIT 许可](./LICENSE)

## 可以做什么

- **日常记账**　按家庭时区查看每日收支、月历和分类占比，按成员筛选，删除后可在 5 秒内撤销。
- **家庭协作**　管理员通过一次性链接邀请成员或帮助重置密码。移出成员后保留历史记录。
- **理财持仓**　记录买入、加仓、估值、赎回和分红，查看扣费后收益和到期提醒。理财收付可联动账本中的资金账户，应用不会连接银行。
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

## 理财持仓与默认账户

升级前，请先[备份并核验数据库](#备份更新与恢复)。启动时自动迁移 v1.0 至 v1.5.1 的数据。只有首次买入时明确记录了付款账户的旧持仓，才会自动关联该账户。原有余额、手续费、余额调整和交易流水保持不变。原本未关联的收支和 CSV 导入记录仍只计入收支报表。

1. 在侧栏或手机总览打开「资金账户」，录入银行存款、现金、电子钱包和其他资产的期初日期与余额。信用卡和贷款按正数填写欠款。已经在理财持仓中记录的金额要从账户余额中扣除，避免重复计算。
2. 新增收入或支出时必须选择关联账户，保存后同步增减余额。账户间调拨、信用卡还款请用「转账」。转账和余额调整不计入收支。
3. 新增产品默认选择**「补录已有持仓」**，适用于账户余额已经扣除买入款的情况。补录时必须选择持有人名下的默认资金账户。买入日期可早于账户期初日期，保存时不会扣款。补记后续变动时请选择「历史补录」。
4. 需要从账面余额扣款时，选择**「实际买入」**和持有人名下的付款账户。实际买入和加仓会预览扣款前余额、本金加手续费和扣款后余额。如果买入当日或当前余额预计为负数，可改为补录，或确认后继续扣款。赎回和现金分红按扣费后的金额入账。修改、删除或撤销会同步更新关联余额和净资产趋势，理财收付不计入日常收支。
5. 在「账户明细」查看每笔交易前后的余额、手续费和关联持仓。可按日期和交易类型筛选，再导出对应明细。用「调整余额」核对所选日期的账面余额和实际余额，系统只记录差额。
6. 总资产包含可用资金、其他资产及理财持仓市值，负余额计入负债。总资产扣除负债后得到净资产。趋势图展示各月末和本月截至今天的余额，补记、修改或撤销旧账后会重新计算。

**默认账户**。实际买入时，付款账户自动成为默认账户。可在持仓详情修改或解除关联，不影响历史收付款。后续加仓、赎回和现金分红时，系统会预选交易当日可用的默认账户，单笔交易也可改用其他账户。

**资金账户**。银行账户、现金和电子钱包卡片分别显示当前余额、关联理财市值和账户合计。账户合计为前两项之和，按持仓的默认资金账户归属。点开账户可查看关联的在持产品。每笔持仓只计入家庭总资产一次。未归档账户可编辑期初日期，最晚为今天，且不能晚于该账户的第一笔流水。仅作默认关联的持仓不会限制期初日期。

在财务总览、理财持仓和日常记账顶部选择成员。资产和持仓按持有人统计，收支按记账人统计。导出的收支明细也按所选成员筛选。家庭成员可查看全部账户、管理自己的账户，管理员可管理所有账户。余额归零后可归档，历史明细保留。需要修改关联账单时，请先重新启用账户。

按 **Esc** 可收起下拉菜单或关闭最上层弹窗。记账内容尚未保存时，需确认后才会丢弃输入。

「导出报表」支持导出家庭或所选成员的财务摘要。原收支 CSV 格式保持不变，完整保留账户余额、转账和收支关联需备份 SQLite 数据库。

## 银行理财、美元理财、黄金与交易市场

- 选择「银行理财」后，可以手动填写总市值，或按份额和单位净值估值。旧持仓和仅填写产品代码的持仓继续手动估值。人民币账本可选配[中国理财网](#每日行情)。
- 持仓列表显示「当日收益」和当日收益率。首次买入日作为基准，当天和前一天都有估值时即可计算。缺少数据时显示「—」，跨多日的变化仍计入累计收益。
- 人民币账本可新增「美元理财」。本金可按人民币实际成本或美元原额录入。市值和后续交易以美元计价，旁边显示折合人民币金额。「实际买入」会从关联账户扣除折算后的本金和手续费，「补录已有持仓」不扣款。历史买入与当前市值可分别填写汇率。
- 选择美元理财或录入新变动时，服务器读取[欧洲央行每日参考汇率](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)，按每美元对应的人民币金额显示，可改填银行成交汇率。请求不含持仓和家庭信息。获取失败时请手动填写。美元原额和汇率随每笔记录保存。更新估值时按新汇率折算市值，历史扣款保持不变。改变汇率本身不会触发账户收付。
- 实物黄金、积存金可选「黄金」。填写持有克重和以家庭币种计价的每克金价，也可直接填写总市值。管理员可在「设置 → 行情设置」开启「黄金行情」。使用自定义行情源时请确认按克报价。更改产品类型不会换算历史数量。黄金 ETF 仍选「ETF」。
- 股票、ETF 和基金可按名称或代码搜索交易市场，也可自填或留空。系统优先推荐家庭币种对应的市场。支持的沪深股票和 ETF 可选 `SH` 或 `SZ`，中国场外基金可选 `CN`，也可以留空。美股可按上市地点选择 `NASDAQ` 或 `NYSE`。能选到市场不代表行情源一定有该产品的报价。
- 升级前请先[备份](#备份更新与恢复)。启动时会自动迁移 v1.0 至 v1.7.0 的数据库，保留原分类和市场代码。如果之前把银行理财记在「货币基金」或「其他」中，请打开原持仓，在「编辑信息」中修改产品类型。历史交易会保留，无需重复添加。

## 国际化设置

- **家庭记账币种**　创建时从 35 种币种中选一种，家庭收支和持仓共用，**创建后无法更改**。CSV 不含币种信息，导入前请自行核对金额，系统不会自动换汇。日元、韩元、越南盾仅支持整数金额。
- **界面语言与时区**　可随时切换英文（默认）和简体中文，切换语言不影响币种。创建家庭时默认使用浏览器时区，管理员可在设置中修改家庭时区。
- **CSV 导入导出**　表头和收支类型按当前界面语言导出，导入兼容中英文 7 列或 8 列文件。分类名、备注和成员昵称保留原文。
- **理财机构**　默认不预设，也可选用中国大陆、美国、英国、香港或台湾的机构列表。管理员可在「设置 → 理财机构管理」中添加银行或券商。
- **理财持仓**　支持现金及储蓄、定期存款、银行理财、货币基金、基金、股票、ETF、黄金、债券和其他共 10 类，人民币账本还支持美元理财。可手动更新市值，也可选配行情源。每位成员可在「设置 → 显示偏好」中选择红涨绿跌或绿涨红跌。

## 估值与收益

旧持仓会保留历史记录，可以继续只填总市值。

1. 在「理财持仓」中填写总市值，或按份额与单价估值。创建持仓或第一次按净值估值时填入持有份额，后续加仓和部分赎回时填写变动份额。份额、单价最多支持 8 位小数，计算出总市值后再按家庭币种取整或保留小数。
2. 在「批量估值」中选择日期，每次最多更新 100 只在持产品，留空的产品保持原样。整批数据一起保存。补录净值时使用当时的份额。修改过去的交易会重算后续按净值计算的市值，手填的总市值保持不变。
3. 分红和赎回均填扣费前金额，另填手续费。选择「红利再投资」时，扣费后的红利增加持仓市值，按份额估值的产品还需填新增份额。红利再投资不增加现金余额。已计入赎回款的分红请勿重复填写。
4. 「收益日历与趋势」显示今日、昨日、本月和今年的收益。可切换成员和产品。按日查看单日明细，按月查看一整年，点击月份展开当月日历。日历与走势保留已结清产品的收益，页面顶部的持有中累计收益只统计在持产品。

月度和年度收益只计入完整落在该期间的变化。跨月变化可计入同一年的年度收益，不分摊到各月。数据不全时显示「部分数据」或「—」。期间收益率以期初市值加期间含费买入成本为分母，只有所有持仓的期初、期末或结清数据齐全且各自分母为正时才显示。

**累计收益** = 当前市值 + 赎回净额 + 现金分红净额 − 含手续费的买入成本。累计收益率按累计收益除以含手续费的买入成本计算。

从「理财持仓」的市值、累计收益、累计买入或提醒卡片进入「持仓产品明细清单」。可同时筛选持有人、产品类型、所属机构和持仓状态。「持有中」包含已加仓的产品。「已加仓」只显示仍在持有且有有效加仓记录的产品。全部赎回后，产品归入「已赎回」。勾选「仅看待处理提醒」可进一步筛选到期或估值过期的持仓。

清单显示首次买入日期。点击「当日收益」或「累计收益」列标题可按金额排序，再次点击可切换升降序。按当日收益排序时，缺少该数据的持仓始终排在最后。

打开产品详情中的「收益走势」，可按日、周、月、年查看收益，也可选择「总收益」查看累计变化。每周从周一开始。因估值缺失而无法跨期拆分的收益只计入总收益，不分摊到各期。

选择「手动录入收益」填写当天的全部盈亏，亏损填负数。系统会根据资金变动反推当日市值，保存时不改变资金账户余额。缺少昨日估值时，需要一并录入昨日收盘市值。再次保存同一天的收益会替换原结果。美元理财按美元填写盈亏，清单按人民币展示含汇率变化的收益。

**当日收益**是相邻两个自然日的累计收益之差。首次买入日作为基准，后续估值或全部赎回确认当天市值。当日收益率 = 当日收益 ÷（前一日市值 + 当日含手续费的买入成本），赎回按日末发生处理。上述收益率均未年化。

例如，昨天市值 1,000，今天加仓 200，日末市值 1,212，当日收益为 12，收益率为 1%。估值日期不连续时显示区间收益。组合标记为「部分更新」时，只合计能算出当日收益的产品。全部持仓均有当日收益且计算基数都大于零时，才显示组合收益率。

## 每日行情

打开「理财持仓 → 行情更新 → 查看明细」，可分别查看账本估值日期、行情源返回的日期和最近同步成功时间。行情同步成功后仍可能等待新净值。选择「仅重试失败项」只会重试当前成员筛选范围内有权限且可以重试的持仓。检测到验证码或访问限制时，系统暂停向该行情源请求一小时，保留上次有效估值。

新安装时所有行情源默认关闭，升级保留已有设置。初始化无需 API Key，公开演示站只使用示例数据，不会对外查询行情。

[行情模块](./packages/market#中文开发说明)随服务端一起打包，仍只需一个 `app` 容器，端口和数据卷不变。天天基金、中国理财网和黄金行情分别开关，可单独启用。

1. 管理员进入「设置 → 行情设置」，选择数据源并测试连接。请确认使用权限覆盖家庭成员查看行情的场景。连接测试会用示例代码消耗一次请求，测试成功后仍需确认具体产品在授权范围内。
2. 在「理财持仓」填写产品代码和持有份额，按需填写交易市场。开启行情前请核对已有持仓的代码。证券代码留空可保留纯手动模式。服务器按产品标识和币种查询价格，份额、成本、备注和家庭信息留在本地。行情源返回的证券价格不会自动换汇。
3. 在「同步设置」点击「立即同步」，可刷新所有已关联行情且你有权编辑的持仓。请先保存或取消对行情源的修改。关闭每日自动同步后仍可手动同步。「最近同步尝试」也包括失败的请求。开启每日自动同步后，服务器每分钟检查新关联的持仓，每天按家庭时区从 21:00 起同步，浏览器关闭后也能执行。关闭所有行情源即可停止自动查询行情。
4. 在「理财持仓」页可按持有人筛选后点击「刷新行情」，或在产品详情点「更新收益」单独刷新该产品。管理员也可从「管理机构」右侧进入「行情设置」。

**黄金行情**在新安装和升级后均默认关闭。打开开关后，可点击「测试连接」或「立即同步」。与账本同币种的黄金持仓只需填写克重，无需产品代码。XAUS 提供每克黄金现货参考价，银行回购价可能不同。若已启用自定义行情源，带代码的黄金持仓优先使用自定义源。发往 XAUS 的请求只包含币种、单位和返回格式选项。价格按实际报价时间对应的家庭日期记录，不回填历史金价。

人民币账本开启天天基金 / 东方财富后，新增理财选择「基金」，输入六位场外基金代码，交易市场留空或选 CN。保存前会自动查询基金名称、最新单位净值和净值日期。请按基金账单填写已确认的持有份额。净值按公布的净值日期记录，早于首次买入日的净值仅供参考。已有持仓可点「补充份额」，选择「填入该净值及日期」后核对并保存。

**中国理财网（可选）**　只在有权自动访问[信息披露平台](https://xinxipilu.chinawealth.com.cn/)时启用。部署者在 Compose 旁的私有 `.env` 中设置 `MARKET_CHINAWEALTH_SIGN_KEY`，执行 `docker compose up -d --wait` 让新配置生效。签名配置不会随开源代码、镜像或账本备份分发。未配置时可继续手动估值。

1. 管理员在人民币账本的「设置 → 行情设置 → 中国市场」开启「中国理财网」，可用「测试连接」验证示例份额。
2. 新增或编辑「银行理财」或「美元理财」，输入产品说明书上的**理财登记编码**，点击「查询」。例如 [`Z7001626000529`](https://xinxipilu.chinawealth.com.cn/queryMenu/prodType/prodTypeDetail?prodRegCode=Z7001626000529) 对应多个子份额。`133064A` 是子份额代码，不能单独用于查询登记信息。请按银行明细选定对应代码，注意与 `133064AM` 区分。
3. 核对产品名称、单位净值和净值日期，填写银行确认的持有份额。已有持仓可补充份额，无需重新买入。查询产品时发送登记编码，查询净值时还会发送所选子份额代码。同步使用实际披露日期，遇到日期间隔会显示区间收益。取消关联后保留原产品代码和历史估值。

**美元净值**。选择「美元理财」或以 USD 计价的「银行理财」，查询结果的币种须与持仓一致。自动估值先用份额乘以美元单位净值，再按净值日的[欧洲央行参考汇率](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml)折算人民币。当日无汇率时最多向前查找 7 天。找不到可用汇率时保留上次估值。将原人民币持仓编辑为「美元理财」会保留原有流水和账户余额。后续使用 USD 计价，再次修改产品类型也会保留 USD。切换币种后请重新核对登记编码与子份额。

**银行销售代码**。新增或编辑理财时，可单独保存银行 App 显示的销售代码。补填销售代码无需删除原登记编码或重新查询，已有行情关联会保留。核对销售机构、登记编码和子份额后，可勾选「同时保存这组代码供家庭成员复用」，也可稍后编辑持仓再勾选。开启中国理财网后，选择同一销售机构并输入销售代码即可查找本地候选。点击「核验并使用」核对份额，销售代码留在本地。未匹配时仍可手动估值。

管理员可在「账户设置 → 行情设置 → 中国理财网 → 管理银行销售代码」搜索、删除或导入导出 JSON。文件含销售机构名、产品名和三个编码，不含账户、金额或持有人。导入时机构名需与账本完全一致，重复记录会跳过，无效文件整批撤回。删除关联记录不会修改已有持仓。

| 数据源 | 支持范围与凭据 | 本地请求上限（每分钟 / 过去 24 小时） |
|---|---|---|
| [天天基金 / 东方财富](https://about.eastmoney.com/home/protocol) | 人民币场外基金、沪深 A 股和常见 ETF。选对产品类型，填六位代码，市场留空或填 `CN`。非官方接口，免 Key。 | 10 / 500 |
| [中国理财网](https://xinxipilu.chinawealth.com.cn/) | 人民币账本中人民币或美元理财的子份额单位净值。需服务端签名配置及独立开关。产品查询、份额净值查询和测试连接各计一次，每次含会话初始化。 | 4 / 500 |
| [XAUS](https://xaus.com/api/) | 按账本币种提供每克黄金现货参考价，免 Key。 | 4 / 500 |
| [Twelve Data](https://twelvedata.com/docs/market-data/time-series) | 全球市场推荐选项。自填 Key，按需填写交易所或 MIC 代码。请查看[数据使用范围](https://support.twelvedata.com/en/articles/18932660-how-you-can-use-the-data)。 | 8 / 800 |
| [Alpha Vantage](https://www.alphavantage.co/documentation/#daily) | 自填 Key，仅限美元账本使用美股代码。 | 5 / 25 |
| [Yahoo Finance](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html) | 非官方接口，免 Key。须事先取得自动访问许可。按需使用含交易所后缀的 Yahoo 代码。 | 10 / 200 |
| 自定义行情源 | 由部署者指定 HTTPS 地址，可选填 Bearer 令牌。 | 20 / 800 |

符合条件的人民币基金优先使用天天基金 / 东方财富。全球行情源支持其覆盖的股票、ETF 和基金。自定义源还可为黄金等带代码的产品提供报价。银行理财和美元理财仅在明确关联中国理财网子份额后更新行情。非官方接口可能变更或中断，请仅在获得授权后启用。实际额度还受服务商套餐限制。

黄金现货报价缓存 1 分钟，其他有效报价缓存 15 分钟。行情延迟或查询失败时，点击「重新获取」会重新请求行情源，失败请求也占用额度。基金净值和收盘价一次同步最多补录最近 5 条，按实际报价日及当时的份额计算。估算值、币种不符、未来日期或最新报价超过 10 天的数据不会入账。行情源修正价格时可更新自动记录。手动编辑后该条记录转为手动估值，同日手填值和已删除记录优先。查询失败保留上次有效估值和日期。跨周末等不连续日期按上方规则计算区间收益。

**密钥和备份**　非本机访问请使用 HTTPS。服务器将 API Key 加密保存，独立密钥文件位于数据库旁，默认路径为 `/data/family-finance.db.market.key`。SQLite 在线备份不包含该文件。请单独妥善保管，或在恢复数据库后到设置页重新填写 API Key。升级前请先备份并校验账本。

**自定义行情源**　将 `MARKET_CUSTOM_URL` 设为可信的固定 HTTPS 地址，地址中不含查询参数、片段或凭据，重启服务后生效。服务器发起 GET 请求，参数为 `symbol`、`exchange`、`currency`、`date`（允许的最晚日期）。可返回一条[报价](./packages/shared/src/market-data.ts)或 JSON 数组。产品代码、市场和币种须与请求对应，日期填实际报价日，价格用最多 8 位小数的正数字符串，类型支持 `close` 和 `nav`。连接测试使用 `IBM` 和家庭币种。

```json
{"symbol":"IBM","exchange":"","currency":"USD","date":"2026-12-24","unitPrice":"123.45","kind":"close"}
```

## Docker 快速开始

以下命令适用于新实例。需要 Docker Engine 和支持 `docker compose up --wait` 的 Compose 插件。建议使用 Docker Engine 28 或更新版本，参见 [Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。

### 使用预构建镜像

在一个新目录下载 [v1.7.1 的 Compose 文件](https://github.com/jeddygong/family-finance/releases/download/v1.7.1/docker-compose.yml)，无需安装 Git 或 Node.js。Docker 会按主机架构选择 Linux AMD64 或 ARM64 镜像。

```bash
mkdir family-finance && cd family-finance
curl -fL https://github.com/jeddygong/family-finance/releases/download/v1.7.1/docker-compose.yml -o docker-compose.yml
docker compose up -d --wait
docker compose ps
```

镜像地址为 `ghcr.io/jeddygong/family-finance:1.7.1`。正式使用时建议固定版本。离线部署请从 [Release](https://github.com/jeddygong/family-finance/releases/tag/v1.7.1) 下载对应架构的 `.tar.gz`、`docker-compose.yml` 和 `SHA256SUMS`，先核对两份文件的 SHA-256。以 Linux AMD64 为例，在下载目录执行以下命令。ARM64 主机将文件名中的 `amd64` 改为 `arm64`。

```bash
sha256sum --check --ignore-missing SHA256SUMS
docker load -i family-finance-1.7.1-linux-amd64.tar.gz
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

2. **更新**。升级前请完成并核验备份。v1.7.1 启动时自动新增黄金行情开关，默认关闭。从 v1.7.0 之前的版本升级时，还会新增银行销售代码字段和本地关联表。原产品代码、登记编码、子份额和行情设置保持不变。更早的版本会在启动时自动完成已有迁移，其中美元理财使用 USD，其他旧持仓使用原家庭币种。保留原数据卷和密钥文件即可继续使用原有持仓、历史估值和[每日行情](#每日行情)设置。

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

打开 [http://localhost:5173](http://localhost:5173)。Vite 将 `/api` 转发到本机 3000 端口，与默认 Docker 端口相同，请避免同时占用。开发数据库默认保存在 `packages/server/data/family-finance.db`。开发服务器读取进程环境变量和可选的 `packages/server/.env`，优先使用进程环境变量，见[后端配置示例](./packages/server/.env.example)。根目录的 Compose 配置只供 Docker 使用。

| 路径 | 技术与职责 |
| --- | --- |
| [packages/shared](./packages/shared) | TypeScript、Zod，统一金额分值、时区、校验、CSV 和持仓计算 |
| [packages/market](./packages/market#中文开发说明) | 行情源、报价校验和欧洲央行参考汇率，随后端部署 |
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
