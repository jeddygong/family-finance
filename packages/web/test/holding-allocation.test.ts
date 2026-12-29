import { afterEach, expect, it } from 'vitest';
import { computed } from 'vue';
import { HOLDING_TYPES, type HoldingType } from '@family-finance/shared';
import { setLocale } from '../src/i18n';
import { holdingAllocation } from '../src/views/holdings/allocation';

function holding(type: HoldingType, currentMarketCents: number) {
  return { type, summary: { currentMarketCents } };
}

afterEach(() => setLocale('en'));

it('translates every chart and filter label with a distinct, stable color per type', () => {
  const items = HOLDING_TYPES.map((type) => holding(type, 100)).reverse();
  const segments = computed(() => holdingAllocation(items));
  setLocale('en');
  expect(segments.value.map(({ key }) => key)).toEqual(HOLDING_TYPES);
  expect(segments.value.map(({ label }) => label)).toEqual([
    'Cash & Savings', 'Fixed Deposit', 'Bank Wealth Product', 'USD Investment', 'Money Market Fund', 'Mutual Fund',
    'Stock', 'ETF', 'Gold', 'Bond', 'Other',
  ]);
  const colors = segments.value.map(({ color }) => color);
  expect(new Set(colors).size).toBe(HOLDING_TYPES.length);

  setLocale('zh-CN');
  expect(segments.value.map(({ label }) => label)).toEqual([
    '现金及储蓄', '定期存款', '银行理财', '美元理财', '货币基金', '基金', '股票', 'ETF', '黄金', '债券', '其他',
  ]);
  expect(segments.value.map(({ color }) => color)).toEqual(colors);
});

it('groups by asset type and keeps a zero-valuation holding available for filtering', () => {
  expect(holdingAllocation([
    holding('etf', 25), holding('bond', 75), holding('etf', 200), holding('other', 0),
  ])).toMatchObject([
    { key: 'etf', count: 2, cents: 225, percent: 75 },
    { key: 'bond', count: 1, cents: 75, percent: 25 },
    { key: 'other', count: 1, cents: 0, percent: 0 },
  ]);
  expect(holdingAllocation([holding('stock', 0)])[0]?.percent).toBe(0);
  expect(holdingAllocation([])).toEqual([]);
});
