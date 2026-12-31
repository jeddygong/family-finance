import type { EnrichedHolding } from '../api/holdings';

/** Offline example for the updates panel only. Demo holdings never enable a source. */
export function sampleMarketUpdate(item: EnrichedHolding): EnrichedHolding {
  const date = item.summary.lastValuationOn;
  if (!date || !item.symbol || !item.summary.quantity || item.summary.status !== 'active') return item;
  const time = date + 'T00:00:00+08:00';
  return {
    ...item,
    market: {
      mode: 'ready', provider: 'custom', autoSync: false, error: null,
      quoteDate: date, lastAttemptAt: time, lastSuccessAt: time, quoteApplied: true,
    },
  };
}
