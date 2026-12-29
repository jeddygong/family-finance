import { HOLDING_TYPES, type HoldingType } from '@family-finance/shared';
import { holdingTypeLabel } from '../../i18n/domain';

const TYPE_COLORS: Record<HoldingType, string> = {
  demand: '#0051d5',
  fixed: '#069669',
  bank_wealth: '#4f46e5',
  usd_wealth: '#167953',
  money_market: '#0891b2',
  fund: '#0b1c30',
  stock: '#7c3aed',
  etf: '#d97706',
  gold: '#eab308',
  bond: '#be185d',
  other: '#64748b',
};

interface AllocationItem {
  type: HoldingType;
  summary: { currentMarketCents: number };
}

export function holdingAllocation(items: readonly AllocationItem[]) {
  const totals = new Map<HoldingType, { cents: number; count: number }>();
  let total = 0;
  for (const { type, summary } of items) {
    const bucket = totals.get(type) ?? { cents: 0, count: 0 };
    bucket.cents += summary.currentMarketCents;
    bucket.count++;
    totals.set(type, bucket);
    total += summary.currentMarketCents;
  }

  return HOLDING_TYPES.flatMap((key) => {
    const bucket = totals.get(key);
    if (!bucket) return [];
    return [{
      key,
      label: holdingTypeLabel(key),
      color: TYPE_COLORS[key],
      ...bucket,
      percent: total > 0 ? Math.round((bucket.cents * 100) / total) : 0,
    }];
  });
}
