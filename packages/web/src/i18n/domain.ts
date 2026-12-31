import {
  MAX_HOLDING_NAME_LENGTH,
  MAX_INSTITUTION_NAME_LENGTH,
  MESSAGES,
  addDays,
  dayTitle as zhDayTitle,
  describeDay as zhDescribeDay,
  describeMonth as zhDescribeMonth,
  type CurrencyCode,
  type HoldingEventType,
  type HoldingType,
  type TransactionType,
} from '@family-finance/shared';
import { isDemo } from '../demo-mode';
import { useI18n, type Locale } from './index';

const CATEGORY_EN_MAP: Record<string, string> = {
  餐饮: 'Dining',
  交通: 'Transit',
  购物: 'Shopping',
  居住: 'Housing',
  娱乐: 'Entertainment',
  医疗: 'Healthcare',
  教育: 'Education',
  其他支出: 'Other Expense',
  工资: 'Salary',
  奖金: 'Bonus',
  理财: 'Investments',
  红包: 'Gifts',
  退款: 'Refund',
  其他收入: 'Other Income',
};

const INSTITUTION_EN_MAP: Record<string, string> = {
  支付宝: 'Alipay',
  招商银行: 'CMB Bank',
  工商银行: 'ICBC',
  青禾证券: 'Greenfield Securities',
  晨光银行: 'Morningstar Bank',
};

const HOLDING_LABELS: Record<HoldingType, Record<Locale, string>> = {
  demand: { en: 'Cash & Savings', 'zh-CN': '现金及储蓄' },
  fixed: { en: 'Fixed Deposit', 'zh-CN': '定期存款' },
  bank_wealth: { en: 'Bank Wealth Product', 'zh-CN': '银行理财' },
  usd_wealth: { en: 'USD Investment', 'zh-CN': '美元理财' },
  money_market: { en: 'Money Market Fund', 'zh-CN': '货币基金' },
  fund: { en: 'Mutual Fund', 'zh-CN': '基金' },
  stock: { en: 'Stock', 'zh-CN': '股票' },
  etf: { en: 'ETF', 'zh-CN': 'ETF' },
  gold: { en: 'Gold', 'zh-CN': '黄金' },
  bond: { en: 'Bond', 'zh-CN': '债券' },
  other: { en: 'Other', 'zh-CN': '其他' },
};

const DEMO_TEXT_EN_MAP: Record<string, string> = {
  晨光演示账本: 'Morningstar Demo Ledger',
  小禾: 'Alex',
  小竹: 'Maya',
  周末早餐: 'Weekend breakfast',
  地铁往返: 'Subway round-trip',
  示例月收入: 'Sample monthly salary',
  本月餐饮: 'Monthly dining',
  通勤与出行: 'Commuting and travel',
  家庭日用品: 'Household supplies',
  示例房租: 'Sample rent',
  晚餐: 'Dinner',
  远山指数基金: 'Horizon Index Fund',
  晨光定期存款: 'Morningstar Fixed Deposit',
  青禾三年期债券: 'Greenfield 3-Year Bond',
  远山成长基金: 'Horizon Growth Fund',
  蓝湖科技: 'Blue Lake Tech',
  工资卡: 'Payroll account',
  生活储蓄: 'Household savings',
  电子钱包: 'Digital wallet',
  家庭用车: 'Family car',
  日常信用卡: 'Daily credit card',
  汽车贷款: 'Car loan',
  核对余额: 'Balance reconciliation',
  青禾短债组合: 'Short-Term Bond Portfolio',
  演示产品: 'Sample holding',
};

const SHARED_MESSAGES_EN: Record<string, string> = {
  '账户名称需为 1–32 个字': 'Account names must be 1–32 characters long',
  '该成员已有同名账户': 'This member already has an account with that name',
  '请选择账户': 'Select an account',
  '估值和红利再投资不能关联资金账户': 'Valuations and reinvested dividends cannot use a cash account.',
  '补录不能产生实际收付款，请清空本次收付款账户': 'Clear the payment account for this entry. Historical entries do not move cash.',
  '资金账户与持仓必须属于同一成员': 'Choose an account owned by the holder.',
  '请选择银行账户、现金或电子钱包': 'Choose a bank account, cash or a digital wallet.',
  '请先解除持仓变动与资金账户的关联再更换持有人': 'Unlink the accounts from this holding’s transactions before changing its owner.',
  [MESSAGES.invalidFee]: 'Enter a valid nonnegative fee.',
  [MESSAGES.feeExceedsProceeds]: 'The fee must be less than the redemption or dividend.',
  [MESSAGES.valuationFee]: 'You cannot charge a fee on a valuation.',
  [MESSAGES.reinvestmentOnlyDividend]: 'Only dividends can be reinvested.',
  '账户不存在': 'Account not found',
  '无权操作此账户': 'You cannot edit this account',
  '账户已归档，请先取消归档': 'Reopen the archived account first',
  '日期不能早于开户日期': 'The date cannot be earlier than the account opening date',
  '请先将账户余额调整为零': 'Bring the account balance to zero before archiving',
  '转出和转入账户不能相同': 'Choose different accounts for the transfer',
  '请选择有效的家庭成员': 'Select a valid household member',
  '请选择账户类型': 'Select an account type',
  '请提供账户名称、期初日期或归档状态': 'Provide an account name, opening date or archive status',
  '期初日期不能晚于该账户的第一笔流水': 'The opening date cannot be later than the first activity on this account.',
  [MESSAGES.bankCodeRequired]: 'Enter the bank product code',
  [MESSAGES.bankLinkInvalid]: 'Check the institution, product code and bank market data settings',
  [MESSAGES.bankPreviewExpired]: 'Product details expired or do not match this holding. Look up the product again before saving.',
  [MESSAGES.invalidSymbol]: 'Enter a product code of up to 32 characters without control characters',
  [MESSAGES.invalidExchange]: 'Enter a market of up to 32 characters without control characters',
  [MESSAGES.invalidQuantity]: 'Enter positive units with up to 12 whole digits and 8 decimal places',
  [MESSAGES.usdRateInvalid]: 'Enter a positive exchange rate with up to 8 decimal places.',
  [MESSAGES.usdCnyOnly]: 'USD investments are only available in non-USD households.',
  [MESSAGES.usdTotalOnly]: 'Choose a valid valuation method for this foreign-currency holding.',
  [MESSAGES.usdRateUnexpected]: 'Only foreign-currency amounts accept an exchange rate.',
  [MESSAGES.usdConversionRange]: 'The converted amount is out of range. Check the original amount and rate.',
  [MESSAGES.usdTypeLocked]: 'The currency of a saved holding cannot be changed.',
  [MESSAGES.initialCurrencyInvalid]: 'Initial investment must use either the household currency or the holding currency.',
  [MESSAGES.invalidUnitPrice]: 'Enter a nonnegative unit price with up to 12 whole digits and 8 decimal places',
  [MESSAGES.quantityRequired]: 'Enter the number of units for this transaction',
  [MESSAGES.trackingRequired]: 'Set units on the initial purchase or the first unit price valuation',
  [MESSAGES.quantityExceeded]: 'Redeem fewer units or use full redemption to close the holding',
  [MESSAGES.unexpectedQuantity]: 'Check earlier unit records. This event cannot set a new balance.',
  [MESSAGES.valuationConflict]: 'Enter either the total market value or the unit price',
  [MESSAGES.valuationOverflow]: 'Units multiplied by the price exceed the market value limit',
  [MESSAGES.initialDateMaturity]: 'The initial purchase must be before maturity',
  '批量估值中不允许重复的持仓': 'Enter each holding only once per batch',
  '已结清的产品不能再录入变动': 'You cannot add events to a closed holding',
  '已结清的产品不能重复录入全部赎回': 'This holding is already fully redeemed',
  '找不到这条变动记录': 'Holding event not found',
  '只能在这里编辑加仓或起始份额记录': 'Only top-up events and the starting units valuation can be edited here.',
  '不能重复编辑同一条变动记录': 'Each holding event can only be edited once per request.',
  [MESSAGES.amountRequired]: 'Please enter an amount',
  [MESSAGES.amountPositive]: 'Amount must be greater than 0',
  [MESSAGES.amountScale]: 'Amount can have at most 2 decimal places',
  [MESSAGES.amountWhole]: 'Enter a whole amount for this currency',
  [MESSAGES.amountFormat]: 'Use a decimal point, for example 12.50',
  [MESSAGES.amountMax]: 'Amount cannot exceed 99,999,999.99',
  [MESSAGES.amountWholeMax]: 'Amount cannot exceed 99,999,999',
  [MESSAGES.categoryRequired]: 'Please select a category',
  [MESSAGES.accountRequired]: 'Please select an account',
  [MESSAGES.defaultAccountRequired]: 'Please select a default account',
  [MESSAGES.categoryNameRequired]: 'Please enter a category name',
  [MESSAGES.categoryNameLength]: 'Category name must be 1–8 characters',
  [MESSAGES.categoryDuplicated]: 'This category already exists',
  [MESSAGES.dateRange]: 'Date must be today or within the past 5 years',
  [MESSAGES.noteMax]: 'Note cannot exceed 50 characters',
  [MESSAGES.savedToast]: 'Saved',
  [MESSAGES.restoredToast]: 'Restored',
  [MESSAGES.networkSaveFailed]: 'Network or server error. Entry was not saved, please try again.',
  [MESSAGES.versionConflict]: 'This entry was modified elsewhere. Refresh before saving.',
  [MESSAGES.invalidCredentials]: 'Invalid email or password',
  [MESSAGES.loginRateLimited]: 'Too many attempts. Please try again in 15 minutes.',
  [MESSAGES.sessionExpiredOnSave]: 'Session expired. Please sign in again before saving.',
  [MESSAGES.inviteInvalid]: 'Invite link has expired. Ask an admin to generate a new one.',
  [MESSAGES.holdingNameRequired]: 'Please enter a product name',
  [MESSAGES.holdingNameMax]: `Product name cannot exceed ${MAX_HOLDING_NAME_LENGTH} characters`,
  [`机构名称需为 1–${MAX_INSTITUTION_NAME_LENGTH} 个字`]:
    `Institution name must be 1–${MAX_INSTITUTION_NAME_LENGTH} characters`,
  '请选择理财机构': 'Select an institution',
  '这个理财机构已经存在': 'This institution already exists',
  '理财机构不存在': 'Institution not found',
  '该机构下还有理财产品，不能删除': 'Cannot delete an institution with existing holdings',
  '请选择持有人': 'Select an owner',
  [MESSAGES.holdingBuyDateFuture]: 'Buy date cannot be in the future',
  [MESSAGES.holdingMaturityRequired]: 'Maturity date is required for fixed-term products',
  [MESSAGES.holdingMaturityOrder]: 'Maturity date must be after the first buy date',
  [MESSAGES.holdingValuationRange]: 'Market value must be between 0 and 99,999,999.99 (max 2 decimals)',
  [MESSAGES.holdingWholeValuationRange]: 'Enter a whole market value between 0 and 99,999,999',
  [MESSAGES.holdingEventDateFuture]: 'Event date cannot be in the future',
  [MESSAGES.holdingEventDateBeforeInitial]: 'Event date cannot be before the first buy date',
  [MESSAGES.holdingRedeemExceedsMarket]: 'Redemption exceeds current market value. Update valuation first.',
  [MESSAGES.holdingMutationNegativeMarket]: 'This change would result in a negative market value. Update valuation first.',
  [MESSAGES.holdingRedeemAllNotLatest]: 'Full redemption date cannot be earlier than other events',
  [MESSAGES.holdingBackdatedBeforeValuationHint]:
    'A later valuation exists. Subsequent values and gains will be recalculated.',
  [MESSAGES.holdingValuationStaleBadge]: 'Valuation stale >30d',
  'CSV 引号未闭合': 'Unclosed quotation mark in CSV',
  'CSV 格式无法解析': 'Unable to parse CSV',
  'CSV 文件为空': 'The CSV file is empty',
  'CSV 导入校验失败': 'CSV validation failed',
  'CSV 表头不匹配，请使用 7 列或 8 列的中文或英文表头':
    'Use the English or Chinese CSV header with 7 or 8 columns',
  '这笔记录已保存，但与本次提交内容不同，请刷新后核对': 'This entry was already saved with different details. Refresh and review it before continuing.',
  '记录编号已被使用': 'This record ID is already in use.',
  '变动编号已被使用': 'This event ID is already in use.',
  '记录编号格式不正确': 'Invalid record ID.',
  '变动编号格式不正确': 'Invalid event ID.',
  '缺少记录编号': 'Missing record ID',
  '日期格式不合法': 'Use YYYY-MM-DD for the date',
  '不能导入未来日期的记录': 'Dates cannot be in the future',
  '时间格式不合法': 'Use HH:mm or HH:mm:ss for the time',
  '类型必须为「收入」「支出」「Income」或「Expense」': 'Use Income or Expense for the type',
  '上传文件不能超过 5MB': 'CSV file cannot exceed 5 MB',
};

const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EN_MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const GOLD_ERRORS: Record<string, Record<Locale, string>> = {
  [MESSAGES.invalidQuantity]: {
    en: 'Enter a positive weight in grams with up to 12 whole digits and 8 decimal places.',
    'zh-CN': '克重须大于 0，整数最多 12 位，小数最多 8 位。',
  },
  [MESSAGES.invalidUnitPrice]: {
    en: 'Enter a nonnegative price per gram with up to 12 whole digits and 8 decimal places.',
    'zh-CN': '每克金价须大于或等于 0，整数最多 12 位，小数最多 8 位。',
  },
  [MESSAGES.quantityRequired]: { en: 'Enter the weight in grams.', 'zh-CN': '请填写黄金克重。' },
  [MESSAGES.trackingRequired]: {
    en: 'Set the weight on the initial purchase or the first valuation using a price per gram.',
    'zh-CN': '请先在首次买入或首次按金价估值时设置持有克重。',
  },
  [MESSAGES.quantityExceeded]: {
    en: 'Sell less than the weight held or choose full redemption to close the holding.',
    'zh-CN': '卖出克重须少于当前持有克重，清仓请选择全部赎回。',
  },
  [MESSAGES.unexpectedQuantity]: {
    en: 'This event cannot set a new weight. Check earlier weight records.',
    'zh-CN': '这条记录不能填写克重，请检查历史克重记录。',
  },
  [MESSAGES.valuationConflict]: { en: 'Enter either the total value or the price per gram.', 'zh-CN': '总市值和每克金价只能填写一项。' },
  [MESSAGES.valuationOverflow]: { en: 'The gold value exceeds the amount limit.', 'zh-CN': '按克重和金价计算的市值超出金额上限。' },
};

export function localizeMessage(msg: string, holdingType?: HoldingType): string {
  const { locale } = useI18n();
  if (holdingType === 'gold' && Object.hasOwn(GOLD_ERRORS, msg)) return GOLD_ERRORS[msg]![locale.value];
  if (locale.value === 'zh-CN') return msg;
  const row = msg.match(/^第 (\d+) 行：(.+)$/);
  if (!row) return SHARED_MESSAGES_EN[msg] ?? msg;
  const reason = row[2]!;
  const translated = SHARED_MESSAGES_EN[reason] ?? reason
    .replace(/^列数不正确，期望 (\d+) 列，实际 (\d+) 列$/, 'Expected $1 columns, found $2')
    .replace(/^单次最多导入 (\d+) 行记录$/, 'Import up to $1 rows at a time');
  return `Row ${row[1]} — ${translated}`;
}

export function txTypeLabel(type: TransactionType): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return type === 'income' ? '收入' : '支出';
  return type === 'income' ? 'Income' : 'Expense';
}

export function holdingTypeLabel(type: HoldingType): string {
  const { locale } = useI18n();
  return HOLDING_LABELS[type][locale.value];
}

type UnitField = 'unitMode' | 'quantity' | 'firstQuantity' | 'unitsAdded' | 'unitsSold' | 'units' |
  'historyUnits' | 'unitPrice' | 'price' | 'available' | 'setUnits' | 'fullRedemption' | 'changes';

export function unitLabel(type: HoldingType, field: UnitField, currency?: CurrencyCode): string {
  const { t } = useI18n();
  return t(type === 'gold' ? `gold.${field}` : `position.${field}`, currency ? { currency } : undefined);
}

export function holdingEventLabel(type: HoldingEventType): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') {
    const map: Record<HoldingEventType, string> = {
      buy_initial: '首次买入',
      dividend: '分红',
      buy_more: '追加买入',
      redeem_part: '部分赎回',
      redeem_all: '全部赎回',
      valuation: '更新市值',
    };
    return map[type];
  }
  const map: Record<HoldingEventType, string> = {
    buy_initial: 'Initial purchase',
    dividend: 'Dividend',
    buy_more: 'Additional purchase',
    redeem_part: 'Partial redemption',
    redeem_all: 'Full redemption',
    valuation: 'Valuation',
  };
  return map[type];
}

export function categoryLabel(name: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return name;
  return CATEGORY_EN_MAP[name] ?? name;
}

export function institutionLabel(name: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return name;
  return INSTITUTION_EN_MAP[name] ?? name;
}

export function demoAwareLabel(text: string | null | undefined, fallback = ''): string {
  if (!text) return fallback;
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return text;
  if (isDemo && DEMO_TEXT_EN_MAP[text]) {
    return DEMO_TEXT_EN_MAP[text];
  }
  return text;
}

export function monthLabel(month: string, today: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return zhDescribeMonth(month, today);
  const [y, m] = month.split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return month;
  return `${EN_MONTHS_LONG[m - 1]} ${y}`;
}

export function dayLabel(date: string, today: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return zhDayTitle(date, today);
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return `${EN_MONTHS_SHORT[m - 1]} ${d}`;
}

export function daySubtitle(date: string, today: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return zhDescribeDay(date, today);
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = EN_WEEKDAYS[dt.getUTCDay()] ?? '';
  const suffix = date === today ? ' · Today' : date === addDays(today, -1) ? ' · Yesterday' : '';
  return `${weekday}, ${EN_MONTHS_SHORT[m - 1]} ${d}, ${y}${suffix}`;
}

export function calendarWeekdays(): readonly string[] {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return ['一', '二', '三', '四', '五', '六', '日'];
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
}
