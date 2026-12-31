import { isWealthType, retryableMarketFailure, supportsBuiltInPrices, type HoldingMarketStatus, type HoldingType, type MarketSyncItem } from '@family-finance/shared';
import { t } from '../../i18n';

export function marketLabel(market: HoldingMarketStatus, type?: HoldingType) {
  if (market.mode === 'settled') return t('holdings.statusSettled');
  if (market.mode === 'missing_units' && type === 'gold') return t('quotes.missingWeight');
  if (market.mode === 'unsupported' && type && !supportsBuiltInPrices(type)) return t('quotes.manual');
  if (market.mode !== 'ready') return t(`quotes.${market.mode}`);
  return market.provider ? t(`market.provider.${market.provider}`) : t('quotes.market');
}

export function marketPresentation(market: HoldingMarketStatus, type: HoldingType, today: string, admin: boolean) {
  const label = marketLabel(market, type);
  if (market.mode === 'settled') return { label, tone: 'muted', action: 'none', button: '' } as const;
  if (market.mode === 'missing_units') {
    return { label, tone: 'warning', action: 'units',
      button: t(type === 'gold' ? 'quotes.fillWeight' : 'quotes.fillUnits') } as const;
  }
  if (market.mode === 'off' && admin) {
    return { label, tone: 'warning', action: 'settings', button: t('market.title') } as const;
  }
  if (market.mode !== 'ready') {
    return { label, tone: market.mode === 'off' ? 'warning' : 'muted', action: 'manual',
      button: t('quotes.manualUpdate') } as const;
  }
  if (market.pausedUntil) {
    return { label: t('updates.paused'), tone: 'warning', action: 'manual', button: t('quotes.manualUpdate') } as const;
  }
  if (market.error && market.error !== 'no_data') {
    return { label: t('quotes.fetchFailed'), tone: 'failed', action: 'sync', button: t('quotes.retry') } as const;
  }
  if (market.error === 'no_data' || (market.quoteDate && market.quoteDate < today)) {
    return { label: t(type === 'fund' || isWealthType(type) ? 'quotes.waitingNav' : 'quotes.waitingPrice'),
      tone: 'pending', action: 'sync', button: t('quotes.retry') } as const;
  }
  return { label: t('quotes.connected'), tone: 'ready', action: 'sync', button: t('quotes.refreshOne') } as const;
}

export function updateStatus(market: HoldingMarketStatus | undefined, type: HoldingType, today: string) {
  if (!market) return { kind: 'manual', label: t('quotes.manual'), retry: false } as const;
  const state = marketPresentation(market, type, today, false);
  if (market.mode !== 'ready') return { kind: 'manual', label: state.label, retry: false } as const;
  if (market.pausedUntil) return { kind: 'paused', label: state.label, retry: false } as const;
  if (state.tone === 'failed') {
    return { kind: 'failed', label: state.label, retry: retryableMarketFailure(market.error) } as const;
  }
  if (state.tone === 'pending') return { kind: 'waiting', label: state.label, retry: false } as const;
  if (!market.quoteDate || !market.lastSuccessAt) return { kind: 'pending', label: t('quotes.pending'), retry: false } as const;
  if (market.quoteApplied === false) return { kind: 'protected', label: t('updates.retained'), retry: false } as const;
  return { kind: 'current', label: t('updates.current'), retry: false } as const;
}

export function syncFeedback(items: readonly MarketSyncItem[]) {
  const counts = { updated: 0, unchanged: 0, manual: 0, failed: 0, cached: 0, waiting: 0, paused: 0 };
  for (const item of items) {
    if (item.error === 'no_data') counts.waiting++;
    else if (item.error === 'restricted') counts.paused++;
    else counts[item.status]++;
    if (item.cached) counts.cached++;
  }
  if (items.length === 1 && items[0]?.error) {
    const error = items[0].error;
    return { message: t(`market.error.${error}`), variant: error === 'no_data' ? 'info' : 'error' } as const;
  }
  const parts = [
    counts.updated && t('quotes.updated', { count: counts.updated }),
    counts.unchanged && t('quotes.unchanged', { count: counts.unchanged }),
    counts.manual && t('quotes.manualKept', { count: counts.manual }),
    counts.failed && t('quotes.failed', { count: counts.failed }),
    counts.waiting && t('updates.waiting', { count: counts.waiting }),
    counts.paused && t('updates.pausedCount', { count: counts.paused }),
    counts.cached && t('quotes.cached', { count: counts.cached }),
  ].filter(Boolean);
  const variant = counts.failed || counts.paused ? 'error' : counts.updated ? 'success' : 'info';
  return { message: parts.join(' · ') || t('quotes.noUpdates'), variant } as const;
}
