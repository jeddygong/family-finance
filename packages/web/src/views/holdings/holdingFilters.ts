import { HOLDING_TYPES, type CurrencyCode, type HoldingType } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';

export function productTypes(currency: CurrencyCode, editing?: HoldingType) {
  return HOLDING_TYPES.filter(key => editing
    ? (editing === 'usd_wealth') === (key === 'usd_wealth')
    : key !== 'usd_wealth' || currency !== 'USD');
}

type FilterRow = Pick<EnrichedHolding, 'ownerUserId' | 'institutionId' | 'type' | 'name' | 'symbol' | 'salesCode' | 'chinaWealthRegCode'> & {
  summary: Pick<EnrichedHolding['summary'], 'status' | 'hasBuyMore' | 'isMaturingSoonOrOverdue' | 'isValuationStale'
    | 'dailyGainCents' | 'cumulativeGainCents' | 'totalBoughtCents' | 'currentMarketCents'>;
};

export function filterPositions<T extends FilterRow>(
  items: readonly T[],
  filters: {
    status: string; alertsOnly?: boolean; owner: string; type: string; institution: string; sort: string;
    ascending?: boolean; search?: string;
  },
  displayName: (name: string) => string = name => name,
) {
  const { status, owner, type, institution, sort } = filters;
  const search = filters.search?.trim().toUpperCase();
  const rows = items.filter(item => {
    const { summary } = item;
    return summary.status === (status === 'settled' ? 'settled' : 'active')
      && (status !== 'added' || summary.hasBuyMore)
      && (!filters.alertsOnly || summary.isMaturingSoonOrOverdue || summary.isValuationStale)
      && (!owner || owner === item.ownerUserId)
      && (!institution || institution === item.institutionId)
      && (!type || type === item.type)
      && (!search || [displayName(item.name), item.symbol, item.salesCode, item.chinaWealthRegCode]
        .some(value => value?.toUpperCase().includes(search)));
  });
  if (sort === 'daily' || sort === 'gain') {
    const metric = sort === 'daily' ? 'dailyGainCents' : 'cumulativeGainCents';
    return rows.sort((a, b) => {
      const left = a.summary[metric];
      const right = b.summary[metric];
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      return filters.ascending ? left - right : right - left;
    });
  }
  if (status === 'settled') return rows;
  const metric = sort === 'bought' ? 'totalBoughtCents' : 'currentMarketCents';
  return rows.sort((a, b) => b.summary[metric] - a.summary[metric]);
}
