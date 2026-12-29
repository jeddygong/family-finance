import { describe, expect, it } from 'vitest';
import {
  accountGroup, buildAccountHistory, computeWealth, isTransactionDraftDirty,
  type AccountMovement, type AccountRecord, type HoldingEventRecord, type TransactionDraft,
} from '../src';

const bank: AccountRecord = {
  id: 'bank', name: 'Bank', type: 'bank', ownerUserId: 'a', openingCents: 10000,
  openedOn: '2023-12-31', version: 1, archivedAt: null,
};
const credit: AccountRecord = {
  ...bank, id: 'card', name: 'Card', type: 'credit', ownerUserId: 'b', openingCents: 4000,
};
const transfer: AccountMovement = {
  id: 'tx', type: 'transfer', fromAccountId: 'bank', toAccountId: 'card', amountCents: 5000,
  occurredOn: '2024-01-01', note: 'Payment', createdBy: 'a', createdAt: '2024-01-01',
};
const purchase = {
  accountId: 'bank', id: 'purchase', type: 'expense', amountCents: 300, occurredOn: '2024-01-31',
  note: 'Tea', createdAt: '2024-01-31',
} as const;
const empty = {
  today: '2024-03-15', currency: 'USD', accounts: [], transactions: [], holdings: [], movements: [],
} as const;
const event: HoldingEventRecord = {
  holdingId: 'fund', id: 'a', type: 'buy_initial', occurredOn: '2024-01-15', amountCents: 2500,
  seq: 1, createdBy: 'a', createdAt: '', updatedAt: '', deletedAt: null, version: 1, quantity: '10',
};

describe('net worth snapshots', () => {
  it('preserves unlinked legacy cash flow outside wealth and ignores future or deleted entries', () => {
    expect(computeWealth({ ...empty, transactions: [{ ...purchase, accountId: null }] }).history)
      .toEqual([expect.objectContaining({ date: empty.today, totalAssetsCents: 0, netWorthCents: 0 })]);
    const { current } = computeWealth({
      ...empty, accounts: [bank], transactions: [
        { ...purchase, deletedAt: '2024-02-01' }, { ...purchase, occurredOn: '2023-12-30' },
        { ...purchase, occurredOn: '2024-03-16' }, { ...purchase, accountId: null, type: 'income' },
      ],
    });
    expect(current.liquidCents).toBe(bank.openingCents);
    const old: TransactionDraft = { type: 'expense', amount: '3', date: '2024-01-31', categoryId: '1', note: '' };
    expect(isTransactionDraftDirty(old, { ...old, accountId: null })).toBe(false);
    expect(isTransactionDraftDirty(old, { ...old, accountId: 'bank' })).toBe(true);
  });

  it('preserves household net worth through transfers, including overpayments and different owners', () => {
    const input = { ...empty, accounts: [bank, credit], movements: [transfer] };
    const { history, current } = computeWealth(input);
    expect(history.map(p => p.date)).toEqual(['2023-12-31', '2024-01-31', '2024-02-29', '2024-03-15']);
    expect(history[0]).toMatchObject({ totalAssetsCents: 10000, liabilitiesCents: 4000, netWorthCents: 6000 });
    expect(current).toMatchObject({ totalAssetsCents: 6000, liabilitiesCents: 0, netWorthCents: 6000 });
    expect(computeWealth({ ...input, memberId: 'a' }).current.netWorthCents).toBe(5000);
    expect(computeWealth({ ...input, memberId: 'b' }).current.netWorthCents).toBe(1000);
    expect(accountGroup({ type: 'credit', balanceCents: 1000 })).toBe('liquid');
    expect(accountGroup({ type: 'wallet', balanceCents: -500 })).toBe('debt');
  });

  it('recalculates later months after an edit, retaining archived account history', () => {
    const accounts = [{ ...bank, archivedAt: '2024-02-10' }, { ...credit, type: 'asset' as const }];
    const movements = [{ ...transfer, fromAccountId: null, toAccountId: 'bank', type: 'adjustment' as const,
      occurredOn: '2024-02-10', amountCents: -9700 }];
    const input = { ...empty, accounts, transactions: [purchase], movements };
    const { history } = computeWealth(input);
    expect(history.map(p => p.netWorthCents)).toEqual([14000, 13700, 4000, 4000]);
    expect(history[3]).toMatchObject({ otherAssetsCents: 4000, liquidCents: 0 });
    const changed = computeWealth({
      ...input, accounts: [bank], transactions: [{ ...purchase, amountCents: 11000 }],
    });
    expect(changed.current).toMatchObject({ totalAssetsCents: 0, liabilitiesCents: 10700, netWorthCents: -10700 });
  });

  it('replays valuations exactly once and stops counting the position on redemption', () => {
    const events: HoldingEventRecord[] = [
      event,
      { ...event, type: 'valuation', id: 'b', seq: 2, occurredOn: '2024-02-01', quantity: null, unitPrice: '2.96' },
      { ...event, type: 'redeem_all', id: 'c', seq: 3, occurredOn: '2024-03-01', quantity: null },
    ];
    const { history } = computeWealth({
      ...empty, currency: 'JPY',
      holdings: [
        { holding: { ownerUserId: 'a' }, events },
        { holding: { ownerUserId: 'b', deletedAt: '2024-01-17' }, events },
      ],
    });
    expect(history.map(p => p.totalAssetsCents)).toEqual([2500, 3000, 0]);
  });

  it('shows signed history on each side of the transfer without double counting a deleted entry', () => {
    const history = (id: string) => buildAccountHistory(id, [bank, credit], [transfer],
      [purchase, { ...purchase, deletedAt: '2024-02-01' }]);
    expect(history('bank').map(row => row.amountCents)).toEqual([-300, -5000]);
    expect(history('bank')[1]?.counterparty).toBe('Card');
    expect(history('card')[0]).toMatchObject({ amountCents: 5000, counterparty: 'Bank' });
  });

  it('uses holding order for tied timestamps and excludes changes outside the current balance period', () => {
    const buy = { ...event, id: 'z', holdingName: 'Fund', accountId: bank.id, feeCents: 15 };
    const payout = { ...buy, id: 'a', seq: 2, type: 'dividend' as const, amountCents: 100 };
    const transactions = [purchase, { ...purchase, occurredOn: '2023-12-01' }];
    const items = buildAccountHistory(bank.id, [bank], [], transactions, [payout, buy], buy.occurredOn);
    expect(items).toMatchObject([
      { type: 'dividend', beforeCents: 7485, afterCents: 7570 },
      { type: 'buy_initial', beforeCents: 10000, afterCents: 7485 },
    ]);
    expect(items[0]).not.toHaveProperty('seq');
  });
});
