import {
  DEFAULT_CURRENCY,
  DEFAULT_GAIN_COLOR,
  DEFAULT_TIMEZONE,
  PRESET_CATEGORIES,
  addDays,
  addMonths,
  computeHoldingSummary,
  daysBetween,
  type AccountMovement,
  type AccountRecord,
  type AccountType,
  type HoldingEventType,
  type HoldingType,
} from '@family-finance/shared';
import type { FamilyInfo, UserPreferences } from '../api/auth';
import type { CategoryItem } from '../api/categories';
import type { FamilyMember } from '../api/family';
import type { EnrichedHolding, EnrichedHoldingEvent, InstitutionItem } from '../api/holdings';
import type { EnrichedTransaction } from '../api/transactions';

export const family: FamilyInfo = {
  id: 'demo-family', name: '晨光演示账本', timezone: DEFAULT_TIMEZONE, currency: DEFAULT_CURRENCY,
};
export const preferences: UserPreferences = {
  gainColor: DEFAULT_GAIN_COLOR,
  lastExpenseCategoryId: null,
  lastIncomeCategoryId: null,
  lastInstitutionId: null,
};

const sampleMembers: Array<Pick<FamilyMember, 'id' | 'nickname' | 'email' | 'role'>> = [
  { id: 'demo-editor', nickname: '小禾', email: 'he@example.test', role: 'member' },
  { id: 'demo-partner', nickname: '小竹', email: 'zhu@example.test', role: 'admin' },
];

export const members: FamilyMember[] = sampleMembers.map((member) => ({
  ...member,
  status: 'active',
  createdAt: '2024-01-01T00:00:00.000Z',
  removedAt: null,
}));

export const categories: CategoryItem[] = PRESET_CATEGORIES.map(({ slug, ...category }) => ({
  ...category,
  id: slug,
  isPreset: true,
  disabled: false,
  isUsed: false,
}));

export const institutions: InstitutionItem[] = [
  { id: 'demo-broker', name: '青禾证券', isPreset: false, sort: 1, inUse: true },
  { id: 'demo-bank', name: '晨光银行', isPreset: false, sort: 2, inUse: true },
];

export type DemoTransaction = EnrichedTransaction & { deletedAt: string | null };

const wallet = { accountId: 'demo-wallet', accountName: '电子钱包' };
const topUp = 150000;
const topUpFee = 200;
const cashDividend = 1200;

export function sampleAccounts(today: string) {
  const openingMonth = addMonths(today.slice(0, 7), -12);
  const seeds: Array<[string, string, AccountType, number, number]> = [
    ['demo-main', '工资卡', 'bank', 3600000, 0],
    ['demo-saving', '生活储蓄', 'bank', 5000000, 1],
    // Keep today's wallet balance at 10,000 after the linked purchase and payout.
    [wallet.accountId, wallet.accountName, 'wallet', 1000000 + topUp - cashDividend, 0],
    ['demo-vehicle', '家庭用车', 'asset', 5200000, 1],
    ['demo-credit', '日常信用卡', 'credit', 600000, 0],
    ['demo-loan', '汽车贷款', 'loan', 2600000, 1],
  ];
  const accounts: AccountRecord[] = seeds.map(([id, name, type, openingCents, index]) => ({
    id, name, type, openingCents, ownerUserId: members[index]!.id,
    version: 1, openedOn: openingMonth + '-01', archivedAt: null,
  }));
  // Synthetic reconciliations are distinct from the sample income and expense entries.
  const changes = [3300, 1500, -2500, 2800, 2600, 4300, 3000, 11200, 6400, -4200, 13000, 18600];
  const movements: AccountMovement[] = changes.map((change, index) => {
    const occurredOn = addMonths(openingMonth, index + 1) + '-01';
    return {
      id: 'demo-adjust-' + index, type: 'adjustment', fromAccountId: null, toAccountId: 'demo-main',
      amountCents: change * 100, occurredOn, note: '核对余额',
      createdBy: members[0]!.id, createdAt: occurredOn + 'T09:30:00+08:00',
    };
  });
  return { accounts, movements };
}

export function sampleTransactions(today: string): DemoTransaction[] {
  const previousMonth = addMonths(today.slice(0, 7), -1);
  const thisMonth = (days: number) => {
    const date = addDays(today, -days);
    return date.slice(0, 7) === today.slice(0, 7) ? date : today.slice(0, 7) + '-01';
  };
  const entries = [
    ['expense-food', 4850, today, '周末早餐', 0],
    ['expense-transport', 1600, today, '地铁往返', 1],
    ['income-salary', 1680000, today, '示例月收入', 0],
    ['income-salary', 1000000, thisMonth(5), '示例月收入', 1],
    ['expense-food', 296150, thisMonth(3), '本月餐饮', 0],
    ['expense-housing', 258000, thisMonth(7), '示例房租', 1],
    ['expense-transport', 170400, thisMonth(10), '通勤与出行', 1],
    ['expense-other', 129000, thisMonth(14), '家庭日用品', 0],
    ['expense-housing', 235000, previousMonth + '-04', '示例房租', 1],
    ['income-salary', 660000, previousMonth + '-08', '示例月收入', 0],
    ['expense-food', 13880, previousMonth + '-12', '晚餐', 1],
  ] as const;

  return entries.map(([categoryId, amountCents, occurredOn, note, memberIndex], index) => {
    const category = categories.find((item) => item.id === categoryId)!;
    const member = members[memberIndex]!;
    const occurredAt = occurredOn + 'T09:30:00';
    const timestamp = occurredAt + '+08:00';
    return {
      id: 'demo-entry-' + index, type: category.type, categoryId, categoryName: category.name,
      amountCents, note, occurredOn, occurredAt, createdBy: member.id, updatedBy: member.id,
      createdByNickname: member.nickname, createdByStatus: member.status, version: 1,
      createdAt: timestamp, updatedAt: timestamp, canEdit: member.id === members[0]!.id,
      deletedAt: null,
    };
  });
}

type HoldingSeed = {
  id: string;
  name: string;
  type: HoldingType;
  institution: InstitutionItem;
  maturityOn?: string;
  ownerIndex?: number;
  events: Array<[
    HoldingEventType, number, number, string?, string?,
    Pick<EnrichedHoldingEvent, 'accountId' | 'accountName' | 'feeCents'>?,
  ]>;
};

export function sampleHoldings(today: string): Array<{
  holding: EnrichedHolding;
  events: EnrichedHoldingEvent[];
}> {
  // Synthetic closes, including a down day, a missing observation and a cash payout.
  const closes = [9080, 9120, 9113, 9085, 9123, 9157, 9130, 9199, 9245, 9233, 9278,
    9262, 9210, 9240, 9268, 9237, 9250, 9261, 9286, 9306, 9265, 9314, 9326];
  const prices: HoldingSeed['events'] = closes.map((value, i) =>
    ['valuation', value * 100, i - closes.length + 1, undefined, (value / 1000).toFixed(3)]);
  // Synthetic month-end closes for the annual view. Keep the gaps in the
  // newer and settled funds so the demo also shows partial coverage.
  function monthEnds(values: number[], purchase = -370, firstDaily = -1) {
    const marks: HoldingSeed['events'] = [];
    values.forEach((value, index) => {
      const next = addMonths(today.slice(0, 7), index + 1 - values.length);
      const offset = daysBetween(today, addDays(next + '-01', -1));
      if (purchase < offset && offset < firstDaily) marks.push(['valuation', value * 100, offset]);
    });
    return marks;
  }
  const seeds: HoldingSeed[] = [
    {
      id: 'demo-index', name: '远山指数基金', type: 'fund', institution: institutions[0]!,
      events: [
        ['buy_initial', 750000, -62, '800'],
        ['buy_more', topUp - topUpFee, -38, '200', undefined, { ...wallet, feeCents: topUpFee }],
        ['dividend', cashDividend, -24, undefined, undefined, wallet], ...prices,
      ],
    },
    {
      id: 'demo-deposit', name: '晨光定期存款', type: 'fixed', institution: institutions[1]!, ownerIndex: 1,
      maturityOn: addDays(today, 12),
      events: [
        ['buy_initial', 6100000, -353],
        ...monthEnds([61040, 61160, 61270, 61380, 61500, 61610, 61720, 61840, 61960, 62080, 62190, 62310], -353, -2),
        ['valuation', 6239200, -2],
        ['valuation', 6239600, -1], ['valuation', 6240000, 0],
      ],
    },
    {
      id: 'demo-bond', name: '青禾三年期债券', type: 'bond', institution: institutions[1]!,
      events: [['buy_initial', 3000000, -370],
        ...monthEnds([30030, 30180, 30210, 30310, 30440, 30520, 30660, 30750, 30860, 30970, 31050, 31140]),
        ['valuation', 3119400, -1], ['valuation', 3120000, 0]],
    },
    {
      id: 'demo-growth', name: '远山成长基金', type: 'fund', institution: institutions[0]!, ownerIndex: 1,
      events: [['buy_initial', 10800000, -370],
        ...monthEnds([108210, 109100, 108880, 110150, 112700, 112540, 113000, 111800, 112420, 114000, 114730, 115060]),
        ['valuation', 11535580, -1], ['valuation', 11547400, 0]],
    },
    {
      id: 'demo-equity', name: '蓝湖科技', type: 'stock', institution: institutions[0]!,
      events: [['buy_initial', 8700000, -370],
        ...monthEnds([87200, 89010, 88200, 89100, 90900, 91120, 92800, 92310, 91250, 91840, 92550, 93050]),
        ['valuation', 9337200, -1], ['valuation', 9360000, 0]],
    },
    {
      id: 'demo-closed', name: '青禾短债组合', type: 'fund', institution: institutions[0]!,
      events: [['buy_initial', 400000, -90], ['redeem_all', 407300, -22]],
    },
  ];

  return seeds.map(({ id, name, type, institution, ownerIndex = 0, maturityOn = null, events: seedEvents }) => {
    const owner = members[ownerIndex]!;
    const events = seedEvents.map(([eventType, amountCents, offset, quantity, unitPrice, funding], index) => {
      const occurredOn = addDays(today, offset);
      const timestamp = occurredOn + 'T09:30:00+08:00';
      return {
        id: id + '-event-' + index, holdingId: id, type: eventType, amountCents, occurredOn,
        ...funding,
        quantity: quantity ?? null, unitPrice: unitPrice ?? null,
        seq: index + 1, createdBy: owner.id, createdByNickname: owner.nickname,
        createdByStatus: owner.status, version: 1, createdAt: timestamp, updatedAt: timestamp,
        canEdit: false, deletedAt: null,
      };
    });
    const initial = events[0]!;
    const holding = {
      id, name, type, currency: family.currency, maturityOn, institutionId: institution.id, institutionName: institution.name,
      symbol: id === 'demo-index' ? 'DEMO' : '', exchange: '',
      defaultAccountId: id === 'demo-index' ? wallet.accountId : null,
      defaultAccountName: id === 'demo-index' ? wallet.accountName : null,
      defaultAccountArchived: false,
      ownerUserId: owner.id, ownerNickname: owner.nickname, ownerStatus: owner.status,
      firstBoughtOn: initial.occurredOn, note: '演示产品', createdBy: owner.id, updatedBy: owner.id,
      version: 1, createdAt: initial.createdAt, updatedAt: events.at(-1)!.updatedAt, canEdit: false,
    };
    const summary = computeHoldingSummary(holding, events, today);
    return { holding: { ...holding, summary }, events: events.slice().reverse() };
  });
}
