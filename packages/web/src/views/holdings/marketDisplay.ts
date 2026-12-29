import { supportsBuiltInPrices, type HoldingMarketStatus, type HoldingType, type MarketSyncItem } from '@family-finance/shared';
import { t } from '../../i18n';

export function marketLabel(market: HoldingMarketStatus, type?: HoldingType) {
  if (market.mode === 'settled') return t('holdings.statusSettled');
  if (market.mode === 'unsupported' && type && !supportsBuiltInPrices(type)) return t('quotes.manual');
  if (market.mode !== 'ready') return t(`quotes.${market.mode}`);
  return market.provider ? t(`market.provider.${market.provider}`) : t('quotes.market');
}

export function syncFeedback(items: readonly MarketSyncItem[]) {
  const counts = { updated: 0, unchanged: 0, manual: 0, failed: 0, cached: 0 };
  for (const item of items) {
    counts[item.status]++;
    if (item.cached) counts.cached++;
  }
  const parts = [
    counts.updated && t('quotes.updated', { count: counts.updated }),
    counts.unchanged && t('quotes.unchanged', { count: counts.unchanged }),
    counts.manual && t('quotes.manualKept', { count: counts.manual }),
    counts.failed && t('quotes.failed', { count: counts.failed }),
    counts.cached && t('quotes.cached', { count: counts.cached }),
  ].filter(Boolean);
  const variant = counts.failed ? 'error' : counts.updated ? 'success' : 'info';
  return { message: parts.join(' · ') || t('quotes.noUpdates'), variant } as const;
}
