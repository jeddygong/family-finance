import { describe, expect, it } from 'vitest';
import { HOLDING_TYPES } from '@family-finance/shared';
import { filterPositions, productTypes } from '../src/views/holdings/holdingFilters';

const filters = { status: 'active', owner: '', type: '', institution: '', sort: 'market' };
const base = {
  id: 'a', name: 'Fund', symbol: 'DEMO', ownerUserId: 'one', institutionId: 'bank', type: 'fund',
  summary: {
    status: 'active', hasBuyMore: true, isMaturingSoonOrOverdue: true, isValuationStale: true,
    currentMarketCents: 100, totalBoughtCents: 90, cumulativeGainCents: 10, dailyGainCents: null,
  },
} as const;
const rows = [
  base,
  { ...base, id: 'b', ownerUserId: 'two', summary: {
    ...base.summary, isMaturingSoonOrOverdue: false, isValuationStale: false,
    currentMarketCents: 200, cumulativeGainCents: -10, totalBoughtCents: 210,
  } },
  { ...base, id: 'c', type: 'stock' as const, institutionId: 'wallet', summary: { ...base.summary, hasBuyMore: false } },
  { ...base, id: 'd', summary: { ...base.summary, status: 'settled' as const } },
];
describe('portfolio list', () => {
  it('finds a renamed bank holding by its saved fields without matching other share classes', () => {
    const bank = {
      ...base, type: 'bank_wealth' as const, name: 'Custom alias', symbol: '', salesCode: 'SALES123',
      bankProduct: {
        ok: true as const, bank: 'icbc' as const, name: 'Official title', salesCode: 'SALES123',
        currency: 'CNY' as const, issuer: 'Issuer', prodRegCode: 'REG123',
        subShareCode: 'CLASS1', subShareCodes: ['CLASS1', 'CLASS2'],
      },
    };
    for (const search of ['alias', 'official', 'reg123', 'Issuer', 'class1']) {
      expect(filterPositions([base, bank], { ...filters, search })).toEqual([bank]);
    }
    expect(filterPositions([bank], { ...filters, search: 'class2' })).toEqual([]);
  });
  it('matches bank sales, registration and share codes independently alongside filters', () => {
    const bank = {
      ...base, type: 'bank_wealth' as const, name: '理财', salesCode: 'GY040220',
      symbol: '26G2085H', chinaWealthRegCode: 'Z7000826001598',
    };
    for (const search of [' gy040220 ', '26g2085h', '7000826001598', '理财']) {
      expect(filterPositions([base, bank], { ...filters, search })).toEqual([bank]);
      expect(filterPositions([bank], { ...filters, search, institution: 'other' })).toEqual([]);
    }
    expect(filterPositions([bank], { ...filters, search: 'Wealth' }, () => 'Bank wealth')).toEqual([bank]);
    expect(filterPositions([base], { ...filters, search: 'demo' })).toEqual([base]);
  });
  it('uses the creation type choices even when no product of that type is held', () => {
    expect(productTypes('CNY')).toEqual(HOLDING_TYPES);
    expect(productTypes('EUR')).toEqual(HOLDING_TYPES);
    expect(productTypes('USD')).toEqual(HOLDING_TYPES.filter(type => type !== 'usd_wealth'));
  });
  it('combines all three dimensions, separates settled rows and shows each alert once', () => {
    expect(filterPositions(rows, { ...filters, owner: 'one', type: 'fund', institution: 'bank' })).toEqual([base]);
    expect(filterPositions(rows, { ...filters, owner: 'two', institution: 'wallet' })).toEqual([]);
    expect(filterPositions(rows, { ...filters, status: 'settled' }).map(r => r.id)).toEqual(['d']);
    expect(filterPositions(rows, { ...filters, alertsOnly: true }).map(r => r.id)).toEqual(['a', 'c']);
  });
  it('limits added positions to active holdings and combines with owner, institution, type and alerts', () => {
    const added = { ...filters, status: 'added' };
    expect(filterPositions(rows, added).map(r => r.id)).toEqual(['b', 'a']);
    expect(filterPositions(rows, { ...added, alertsOnly: true })).toEqual([base]);
    expect(filterPositions(rows, { ...added, owner: 'one', type: 'fund', institution: 'bank' })).toEqual([base]);
    expect(filterPositions(rows, { ...added, owner: 'one', type: 'stock' })).toEqual([]);
  });
  it('orders the active holdings by the selected metric without changing the source', () => {
    expect(filterPositions(rows, filters)[0]?.id).toBe('b');
    expect(filterPositions(rows, { ...filters, sort: 'gain' })[0]?.id).toBe('a');
    expect(filterPositions(rows, { ...filters, sort: 'bought' })[0]?.id).toBe('b');
    expect(rows[0]?.id).toBe('a');
  });
  it('sorts daily amounts in either direction, leaving missing values last and ties stable', () => {
    const items = [null, 0, -28, 92, 0, null].map((dailyGainCents, id) => ({
      ...base, id, summary: { ...base.summary, dailyGainCents },
    }));
    const sort = (ascending: boolean) =>
      filterPositions(items, { ...filters, sort: 'daily', ascending }).map(row => row.id);
    expect(sort(false)).toEqual([3, 1, 4, 2, 0, 5]);
    expect(sort(true)).toEqual([2, 1, 4, 3, 0, 5]);
  });
  it('supports cumulative sorting on redeemed positions and respects filters', () => {
    const items = rows.map(row => ({ ...row, summary: { ...row.summary, status: 'settled' as const } }));
    const query = { ...filters, status: 'settled', sort: 'gain', type: 'fund' };
    expect(filterPositions(items, query).map(row => row.id)).toEqual(['a', 'd', 'b']);
    expect(filterPositions(items, { ...query, ascending: true }).map(row => row.id)).toEqual(['b', 'a', 'd']);
  });
});
