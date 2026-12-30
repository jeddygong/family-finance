import { HOLDING_TYPES, type CurrencyCode, type HoldingType } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';

export function productTypes(currency: CurrencyCode, editing?: HoldingType) {
  return HOLDING_TYPES.filter(key => editing
    ? (editing === 'usd_wealth') === (key === 'usd_wealth')
    : key !== 'usd_wealth' || currency === 'CNY');
}

type FilterRow = Pick<EnrichedHolding, 'ownerUserId' | 'institutionId' | 'type'> & {
  summary: Pick<EnrichedHolding['summary'], 'status' | 'hasBuyMore' | 'isMaturingSoonOrOverdue' | 'isValuationStale'
    | 'cumulativeGainCents' | 'totalBoughtCents' | 'currentMarketCents'>;
};

export function filterPositions<T extends FilterRow>(
  items: readonly T[],
  filters: { status: string; alertsOnly?: boolean; owner: string; type: string; institution: string; sort: string },
) {
  const { status, owner, type, institution, sort } = filters;
  const rows = items.filter(item => {
    const { summary } = item;
    return summary.status === (status === 'settled' ? 'settled' : 'active')
      && (status !== 'added' || summary.hasBuyMore)
      && (!filters.alertsOnly || summary.isMaturingSoonOrOverdue || summary.isValuationStale)
      && (!owner || owner === item.ownerUserId)
      && (!institution || institution === item.institutionId)
      && (!type || type === item.type);
  });
  if (status === 'settled') return rows;
  const metric = sort === 'gain' ? 'cumulativeGainCents' : sort === 'bought' ? 'totalBoughtCents' : 'currentMarketCents';
  return rows.sort((a, b) => b.summary[metric] - a.summary[metric]);
}
