import type { PresetCategoryDefinition, PresetInstitutionDefinition, TransactionType } from './types';

export const MAX_CENTS = 9_999_999_999;
export const UNDO_MS = 5_000;
export const MAX_RECORD_YEARS_BACK = 5;
export const MAX_NOTE_LENGTH = 50;
export const MIN_CATEGORY_NAME_LENGTH = 1;
export const MAX_CATEGORY_NAME_LENGTH = 8;
export const MIN_HOLDING_NAME_LENGTH = 1;
export const MAX_HOLDING_NAME_LENGTH = 100;
export const MIN_INSTITUTION_NAME_LENGTH = 1;
export const MAX_INSTITUTION_NAME_LENGTH = 64;
export const MIN_FAMILY_NAME_LENGTH = 1;
export const MAX_FAMILY_NAME_LENGTH = 20;
export const MIN_NICKNAME_LENGTH = 1;
export const MAX_NICKNAME_LENGTH = 12;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 64;
export const HOLDING_REMINDER_DAYS = 30;
/** Maximum calendar span for a provider-confirmed pair of consecutive NAVs. */
export const MAX_QUOTE_GAP_DAYS = 10;
export const MAX_CSV_IMPORT_ROWS = 10_000;

export const DEFAULT_TIMEZONE = 'Asia/Shanghai';
export const DEFAULT_FAMILY_NAME = '我们的家';

// Storage stays in hundredths. Only currencies with zero or two decimal places are supported.
export const CURRENCY_CODES = [
  'CNY', 'USD', 'EUR', 'GBP', 'HKD', 'TWD', 'JPY', 'KRW', 'SGD', 'CAD', 'AUD', 'NZD',
  'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'TRY', 'UAH', 'INR', 'IDR',
  'MYR', 'PHP', 'THB', 'VND', 'BRL', 'MXN', 'ZAR', 'AED', 'SAR', 'ILS', 'RUB',
] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];
export const DEFAULT_CURRENCY = 'CNY';
export const GAIN_COLORS = ['red-up', 'green-up'] as const;
export type GainColor = (typeof GAIN_COLORS)[number];
export const DEFAULT_GAIN_COLOR = 'red-up';

export const TRANSACTION_TYPES: readonly TransactionType[] = ['expense', 'income'];
export const HOLDING_TYPES = [
  'demand', 'fixed', 'bank_wealth', 'usd_wealth', 'money_market', 'fund', 'stock', 'etf', 'gold', 'bond', 'other',
] as const;

export const PRESET_CATEGORIES: readonly PresetCategoryDefinition[] = [
  { slug: 'expense-food', type: 'expense', name: '餐饮', sort: 1 },
  { slug: 'expense-transport', type: 'expense', name: '交通', sort: 2 },
  { slug: 'expense-shopping', type: 'expense', name: '购物', sort: 3 },
  { slug: 'expense-housing', type: 'expense', name: '居住', sort: 4 },
  { slug: 'expense-fun', type: 'expense', name: '娱乐', sort: 5 },
  { slug: 'expense-medical', type: 'expense', name: '医疗', sort: 6 },
  { slug: 'expense-edu', type: 'expense', name: '教育', sort: 7 },
  { slug: 'expense-other', type: 'expense', name: '其他支出', sort: 8 },
  { slug: 'income-salary', type: 'income', name: '工资', sort: 1 },
  { slug: 'income-bonus', type: 'income', name: '奖金', sort: 2 },
  { slug: 'income-invest', type: 'income', name: '理财', sort: 3 },
  { slug: 'income-redpacket', type: 'income', name: '红包', sort: 4 },
  { slug: 'income-refund', type: 'income', name: '退款', sort: 5 },
  { slug: 'income-other', type: 'income', name: '其他收入', sort: 6 },
];

export const PRESET_INSTITUTIONS: readonly PresetInstitutionDefinition[] = [
  { slug: 'inst-alipay', name: '支付宝', sort: 1 },
  { slug: 'inst-cmb', name: '招商银行', sort: 2 },
  { slug: 'inst-icbc', name: '工商银行', sort: 3 },
];

export const INSTITUTION_PRESET_KEYS = ['none', 'CN', 'US', 'GB', 'HK', 'TW'] as const;
export type InstitutionPreset = (typeof INSTITUTION_PRESET_KEYS)[number];

function institutionList(region: string, ...names: string[]): PresetInstitutionDefinition[] {
  return names.map((name, index) => ({
    slug: `inst-${region}-${index + 1}`,
    name,
    sort: index + 1,
  }));
}

export const INSTITUTION_PRESETS: Record<InstitutionPreset, readonly PresetInstitutionDefinition[]> = {
  none: [],
  CN: PRESET_INSTITUTIONS,
  US: institutionList('us', 'Chase', 'Fidelity', 'Vanguard'),
  GB: institutionList('gb', 'Barclays', 'HSBC UK', 'Vanguard'),
  HK: institutionList('hk', 'HSBC Hong Kong', 'Hang Seng Bank', 'BOC Hong Kong'),
  TW: institutionList('tw', 'CTBC Bank', 'Cathay United Bank', 'E.SUN Bank'),
};

export const MESSAGES = {
  bankCodeRequired: '请输入银行产品代码',
  bankLinkInvalid: '请核对所属机构、产品代码和银行行情设置',
  bankPreviewExpired: '产品资料已过期或与持仓不符，请重新查询后保存',
  invalidSymbol: '产品代码不能超过 32 个字符，且不能包含控制字符',
  invalidExchange: '交易市场不能超过 32 个字符，且不能包含控制字符',
  invalidQuantity: '份额须大于 0，整数最多 12 位，小数最多 8 位',
  usdRateInvalid: '请填写大于 0 的汇率，最多 8 位小数',
  usdCnyOnly: '美元理财仅适用于非美元家庭账本',
  usdTotalOnly: '外币持仓请选择有效的估值方式',
  usdRateUnexpected: '仅外币计价的金额需要填写汇率',
  usdConversionRange: '折算后的金额超出可记录范围，请核对原币金额与汇率',
  usdTypeLocked: '已保存的持仓不能更改计价币种',
  initialCurrencyInvalid: '首次买入本金只能使用家庭初始化币种或该产品计价币种',
  invalidUnitPrice: '单位净值须大于或等于 0，整数最多 12 位，小数最多 8 位',
  quantityRequired: '请填写对应的份额',
  trackingRequired: '请先在首次买入或首次净值估值时设置持有份额',
  quantityExceeded: '部分赎回的份额须少于当前份额，清仓请选择全部赎回',
  unexpectedQuantity: '这条记录不能填写份额，请检查历史份额记录',
  valuationConflict: '请仅填写市值或单位净值其中一项',
  valuationOverflow: '按份额和单位净值计算的市值超出金额上限',
  initialDateMaturity: '首次买入日期须早于到期日期',
  amountRequired: '请输入金额',
  amountPositive: '金额需大于 0',
  amountScale: '金额最多保留两位小数',
  amountWhole: '该币种的金额必须为整数',
  amountFormat: '请使用小数点输入金额，例如 12.50',
  amountMax: '单笔金额不能超过 99,999,999.99',
  amountWholeMax: '单笔金额不能超过 99,999,999',
  categoryRequired: '请选择分类',
  accountRequired: '请选择关联账户',
  defaultAccountRequired: '请选择默认资金账户',
  categoryNameRequired: '请输入分类名称',
  categoryNameLength: '分类名称需为 1–8 个字',
  categoryDuplicated: '这个分类已经存在',
  dateRange: '只能记录今天或过去 5 年内的日期',
  noteMax: '备注最多 50 字',
  savedToast: '已记下',
  restoredToast: '已恢复',
  networkSaveFailed: '网络或服务异常，账目未保存，请稍后重试',
  versionConflict: '这笔刚被修改过，请刷新后再改',
  invalidCredentials: '邮箱或密码不正确',
  loginRateLimited: '尝试过于频繁，请 15 分钟后再试',
  sessionExpiredOnSave: '登录已过期，请重新登录后再保存',
  inviteInvalid: '邀请链接已失效，请联系管理员重新生成',
  holdingNameRequired: '请输入产品名称',
  holdingNameMax: `产品名称最多 ${MAX_HOLDING_NAME_LENGTH} 字`,
  holdingBuyDateFuture: '买入日期不能晚于今天',
  holdingMaturityRequired: '定期类需要填写到期日',
  holdingMaturityOrder: '到期日需晚于首次买入日期',
  holdingValuationRange: '市值需为 0 到 99,999,999.99 之间的金额，最多两位小数',
  holdingWholeValuationRange: '市值需为 0 到 99,999,999 之间的整数',
  holdingEventDateFuture: '日期不能晚于今天',
  holdingEventDateBeforeInitial: '日期不能早于首次买入日期',
  invalidFee: '手续费须为有效的非负金额',
  feeExceedsProceeds: '手续费须小于赎回或分红金额',
  valuationFee: '估值不能收取手续费',
  reinvestmentOnlyDividend: '只有分红可以选择红利再投资',
  holdingRedeemExceedsMarket: '赎回金额超过当前市值，请先更新市值',
  holdingMutationNegativeMarket: '这样改会让当前市值小于 0，请先更新市值',
  holdingRedeemAllNotLatest: '全部赎回的日期不能早于其他变动',
  holdingBackdatedBeforeValuationHint: '此日期之后已有估值，后续市值和收益将按历史变动重新计算',
  holdingValuationStaleBadge: '市值超过 30 天未更新',
} as const;
