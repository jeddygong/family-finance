import {
  DEFAULT_CURRENCY,
  DEFAULT_GAIN_COLOR,
  DEFAULT_TIMEZONE,
  PRESET_CATEGORIES,
  addDays,
  addMonths,
  computeHoldingSummary,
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

export function sampleTransactions(today: string): DemoTransaction[] {
  const previousMonth = addMonths(today.slice(0, 7), -1);
  const entries = [
    ['expense-food', 4850, today, '周末早餐', 0],
    ['expense-transport', 1600, today, '地铁往返', 1],
    ['income-salary', 680000, today, '示例月收入', 0],
    ['expense-shopping', 16900, addDays(today, -2), '厨房收纳', 1],
    ['expense-food', 12860, addDays(today, -3), '采购食材', 0],
    ['expense-fun', 9600, addDays(today, -6), '电影票', 0],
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
  events: Array<[HoldingEventType, number, number, string?, string?]>;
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
  const seeds: HoldingSeed[] = [
    {
      id: 'demo-index', name: '远山指数基金', type: 'fund', institution: institutions[0]!,
      events: [
        ['buy_initial', 750000, -62, '800'], ['buy_more', 150000, -38, '200'],
        ['dividend', 1200, -24], ...prices,
      ],
    },
    {
      id: 'demo-deposit', name: '晨光三个月定存', type: 'fixed', institution: institutions[1]!,
      maturityOn: addDays(today, 12),
      events: [
        ['buy_initial', 1200000, -78], ['valuation', 1210400, -2],
        ['valuation', 1210520, -1], ['valuation', 1210650, 0],
      ],
    },
    {
      id: 'demo-cash', name: '日常备用金', type: 'demand', institution: institutions[1]!,
      events: [['buy_initial', 370000, -80], ['valuation', 371900, -45]],
    },
    {
      id: 'demo-closed', name: '青禾短债组合', type: 'fund', institution: institutions[0]!,
      events: [['buy_initial', 400000, -90], ['redeem_all', 407300, -22]],
    },
  ];

  return seeds.map(({ id, name, type, institution, maturityOn = null, events: seedEvents }) => {
    const owner = members[0]!;
    const events = seedEvents.map(([eventType, amountCents, offset, quantity, unitPrice], index) => {
      const occurredOn = addDays(today, offset);
      const timestamp = occurredOn + 'T09:30:00+08:00';
      return {
        id: id + '-event-' + index, holdingId: id, type: eventType, amountCents, occurredOn,
        quantity: quantity ?? null, unitPrice: unitPrice ?? null,
        seq: index + 1, createdBy: owner.id, createdByNickname: owner.nickname,
        createdByStatus: owner.status, version: 1, createdAt: timestamp, updatedAt: timestamp,
        canEdit: false, deletedAt: null,
      };
    });
    const initial = events[0]!;
    const holding = {
      id, name, type, maturityOn, institutionId: institution.id, institutionName: institution.name,
      symbol: id === 'demo-index' ? 'DEMO' : '', exchange: '',
      ownerUserId: owner.id, ownerNickname: owner.nickname, ownerStatus: owner.status,
      firstBoughtOn: initial.occurredOn, note: '演示产品', createdBy: owner.id, updatedBy: owner.id,
      version: 1, createdAt: initial.createdAt, updatedAt: events.at(-1)!.updatedAt, canEdit: false,
    };
    const summary = computeHoldingSummary(holding, events, today);
    return { holding: { ...holding, summary }, events: events.slice().reverse() };
  });
}
