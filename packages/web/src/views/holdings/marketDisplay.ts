import { supportsBuiltInPrices, type HoldingMarketStatus, type HoldingType, type MarketSyncItem } from '@family-finance/shared';
import { t } from '../../i18n';

export function marketLabel(market: HoldingMarketStatus, type?: HoldingType) {
  if (market.mode === 'settled') return t('holdings.statusSettled');
  if (market.mode === 'unsupported' && type && !supportsBuiltInPrices(type)) return t('quotes.manual');
  if (market.mode !== 'ready') return t(`quotes.${market.mode}`);
  return market.provider ? t(`market.provider.${market.provider}`) : t('quotes.market');
}

export function marketPresentation(market: HoldingMarketStatus, type: HoldingType, today: string, admin: boolean) {
  const label = marketLabel(market, type);
  if (market.mode === 'settled') return { label, tone: 'muted', action: 'none', button: '' } as const;
  if (market.mode === 'missing_units') {
    const gold = type === 'gold';
    return { label: gold ? t('quotes.missingWeight') : label, tone: 'warning', action: 'units',
      button: t(gold ? 'quotes.fillWeight' : 'quotes.fillUnits') } as const;
  }
  if (market.mode === 'off' && admin) {
    return { label, tone: 'warning', action: 'settings', button: t('market.title') } as const;
  }
  if (market.mode !== 'ready') {
    return { label, tone: market.mode === 'off' ? 'warning' : 'muted', action: 'manual',
      button: t('quotes.manualUpdate') } as const;
  }
  if (market.error && market.error !== 'no_data') {
    return { label: t('quotes.fetchFailed'), tone: 'failed', action: 'sync', button: t('quotes.retry') } as const;
  }
  if (market.error === 'no_data' || (market.quoteDate && market.quoteDate < today)) {
    return { label: t(type === 'fund' || type === 'bank_wealth' ? 'quotes.waitingNav' : 'quotes.waitingPrice'),
      tone: 'pending', action: 'sync', button: t('quotes.retry') } as const;
  }
  return { label: t('quotes.connected'), tone: 'ready', action: 'sync', button: t('quotes.refreshOne') } as const;
}

export function syncFeedback(items: readonly MarketSyncItem[]) {
  const counts = { updated: 0, unchanged: 0, manual: 0, failed: 0, cached: 0 };
  for (const item of items) {
    counts[item.status]++;
    if (item.cached) counts.cached++;
  }
  if (items.length === 1 && items[0]?.error === 'no_data') {
    return { message: t('market.error.no_data'), variant: 'info' } as const;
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
