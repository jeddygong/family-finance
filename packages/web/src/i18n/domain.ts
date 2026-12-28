import {
  MESSAGES,
  addDays,
  dayTitle as zhDayTitle,
  describeDay as zhDescribeDay,
  describeMonth as zhDescribeMonth,
  type HoldingEventType,
  type HoldingType,
  type TransactionType,
} from '@family-finance/shared';
import { isDemo } from '../demo-mode';
import { useI18n } from './index';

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

const DEMO_TEXT_EN_MAP: Record<string, string> = {
  晨光演示账本: 'Morningstar Demo Ledger',
  小禾: 'Alex',
  小竹: 'Maya',
  周末早餐: 'Weekend breakfast',
  地铁往返: 'Subway round-trip',
  示例月收入: 'Sample monthly salary',
  厨房收纳: 'Kitchen organizer',
  采购食材: 'Groceries',
  电影票: 'Movie tickets',
  示例房租: 'Sample rent',
  晚餐: 'Dinner',
  远山指数基金: 'Horizon Index Fund',
  晨光三个月定存: '90-Day Fixed Deposit',
  日常备用金: 'Emergency Cash Fund',
  青禾短债组合: 'Short-Term Bond Portfolio',
  演示产品: 'Sample holding',
};

const SHARED_MESSAGES_EN: Record<string, string> = {
  [MESSAGES.amountRequired]: 'Please enter an amount',
  [MESSAGES.amountPositive]: 'Amount must be greater than 0',
  [MESSAGES.amountScale]: 'Amount can have at most 2 decimal places',
  [MESSAGES.amountMax]: 'Amount cannot exceed 99,999,999.99',
  [MESSAGES.categoryRequired]: 'Please select a category',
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
  [MESSAGES.holdingNameMax]: 'Product name cannot exceed 20 characters',
  [MESSAGES.holdingBuyDateFuture]: 'Buy date cannot be in the future',
  [MESSAGES.holdingMaturityRequired]: 'Maturity date is required for fixed-term products',
  [MESSAGES.holdingMaturityOrder]: 'Maturity date must be after the first buy date',
  [MESSAGES.holdingValuationRange]: 'Market value must be between 0 and 99,999,999.99 (max 2 decimals)',
  [MESSAGES.holdingEventDateFuture]: 'Event date cannot be in the future',
  [MESSAGES.holdingEventDateBeforeInitial]: 'Event date cannot be before the first buy date',
  [MESSAGES.holdingRedeemExceedsMarket]: 'Redemption exceeds current market value. Update valuation first.',
  [MESSAGES.holdingMutationNegativeMarket]: 'This change would result in a negative market value. Update valuation first.',
  [MESSAGES.holdingRedeemAllNotLatest]: 'Full redemption date cannot be earlier than other events',
  [MESSAGES.holdingBackdatedBeforeValuationHint]:
    'A later valuation exists; this backdated entry will not change the current market value.',
  [MESSAGES.holdingValuationStaleBadge]: 'Valuation stale >30d',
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

export function localizeMessage(msg: string): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return msg;
  return SHARED_MESSAGES_EN[msg] ?? msg;
}

export function txTypeLabel(type: TransactionType): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') return type === 'income' ? '收入' : '支出';
  return type === 'income' ? 'Income' : 'Expense';
}

export function holdingTypeLabel(type: HoldingType): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') {
    if (type === 'demand') return '活期类';
    if (type === 'fixed') return '定期类';
    return '基金';
  }
  if (type === 'demand') return 'Flexible';
  if (type === 'fixed') return 'Fixed Term';
  return 'Fund';
}

export function holdingEventLabel(type: HoldingEventType): string {
  const { locale } = useI18n();
  if (locale.value === 'zh-CN') {
    const map: Record<HoldingEventType, string> = {
      buy_initial: '首次买入',
      buy_more: '追加买入',
      redeem_part: '部分赎回',
      redeem_all: '全部赎回',
      valuation: '更新市值',
    };
    return map[type];
  }
  const map: Record<HoldingEventType, string> = {
    buy_initial: 'Initial Buy',
    buy_more: 'Add Position',
    redeem_part: 'Partial Redeem',
    redeem_all: 'Full Redeem',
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
