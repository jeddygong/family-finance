import { describe, expect, it } from 'vitest';
import {
  PRESET_CATEGORIES,
  datesWithRecords,
  dayTransactions,
  expenseBreakdown,
  filterTransactionsByMember,
  preferredCategoryId,
  selectableCategories,
  sumTransactions,
  type CategoryRecord,
  type TransactionRecord,
} from '../src/index';

const categories: CategoryRecord[] = [
  ...PRESET_CATEGORIES.map((preset) => ({
    id: preset.slug,
    type: preset.type,
    name: preset.name,
    isPreset: true,
    disabled: false,
    sort: preset.sort,
  })),
  {
    id: 'custom-pet',
    type: 'expense',
    name: '宠物',
    isPreset: false,
    disabled: true,
    sort: 20,
  },
];

const records: TransactionRecord[] = [
  {
    id: 'tx-1',
    type: 'expense',
    amountCents: 3000,
    categoryId: 'expense-food',
    occurredOn: '2026-10-28',
    occurredAt: '2026-10-28T08:00:00',
    note: '早餐',
    createdBy: 'user-a',
    createdAt: '2026-10-28T08:00:00',
    updatedAt: '2026-10-28T08:00:00',
  },
  {
    id: 'tx-2',
    type: 'expense',
    amountCents: 2000,
    categoryId: 'expense-transport',
    occurredOn: '2026-10-28',
    occurredAt: '2026-10-28T19:00:00',
    note: '打车',
    createdBy: 'user-b',
    createdAt: '2026-10-28T19:00:00',
    updatedAt: '2026-10-28T19:00:00',
  },
  {
    id: 'tx-3',
    type: 'income',
    amountCents: 1000000,
    categoryId: 'income-salary',
    occurredOn: '2026-10-15',
    occurredAt: '2026-10-15T10:00:00',
    note: '',
    createdBy: 'user-a',
    createdAt: '2026-10-15T10:00:00',
    updatedAt: '2026-10-15T10:00:00',
  },
  {
    id: 'tx-deleted',
    type: 'expense',
    amountCents: 99900,
    categoryId: 'expense-shopping',
    occurredOn: '2026-10-28',
    occurredAt: '2026-10-28T20:00:00',
    note: '待撤销删除',
    createdBy: 'user-a',
    deletedAt: '2026-10-28T20:01:00',
    createdAt: '2026-10-28T20:00:00',
    updatedAt: '2026-10-28T20:01:00',
  },
];

describe('ledger aggregation and filtering', () => {
  it('sums active transactions in cents and ignores soft-deleted entries', () => {
    expect(sumTransactions(records)).toEqual({
      income: 1000000,
      expense: 5000,
      balance: 995000,
    });
  });

  it('orders daily transactions newest first and filters by family member (TF7)', () => {
    const oct28 = dayTransactions(records, '2026-10-28');
    expect(oct28.map((item) => item.id)).toEqual(['tx-2', 'tx-1']);

    const onlyMemberB = filterTransactionsByMember(records, 'user-b');
    expect(sumTransactions(onlyMemberB)).toEqual({
      income: 0,
      expense: 2000,
      balance: -2000,
    });
  });

  it('computes monthly expense breakdown without forcing rounded percentages to 100%', () => {
    const breakdown = expenseBreakdown(records, categories, '2026-10');
    expect(breakdown).toEqual({
      total: 5000,
      rows: [
        { id: 'expense-food', name: '餐饮', cents: 3000, percent: 60 },
        { id: 'expense-transport', name: '交通', cents: 2000, percent: 40 },
      ],
    });

    const threeWay: TransactionRecord[] = [
      { ...records[0]!, id: 'eq-1', categoryId: 'expense-food', amountCents: 100 },
      { ...records[0]!, id: 'eq-2', categoryId: 'expense-transport', amountCents: 100 },
      { ...records[0]!, id: 'eq-3', categoryId: 'expense-shopping', amountCents: 100 },
    ];
    const rounded = expenseBreakdown(threeWay, categories, '2026-10');
    expect(rounded.rows.map((row) => row.percent)).toEqual([33, 33, 33]);
    expect([...datesWithRecords(records, '2026-10')].sort()).toEqual([
      '2026-10-15',
      '2026-10-28',
    ]);
  });

  it('resolves selectable and preferred categories while respecting disabled flags', () => {
    expect(
      selectableCategories(categories, 'expense').some((cat) => cat.id === 'custom-pet'),
    ).toBe(false);
    expect(
      selectableCategories(categories, 'expense', 'custom-pet').some(
        (cat) => cat.id === 'custom-pet',
      ),
    ).toBe(true);
    expect(preferredCategoryId(categories, 'expense', 'expense-transport')).toBe(
      'expense-transport',
    );
    expect(preferredCategoryId(categories, 'expense', 'custom-pet')).toBe('expense-food');
    expect(preferredCategoryId(categories, 'income', null)).toBe('income-salary');
  });
});
