import {
  isWealthType, marketRoute, supportsBuiltInPrices, supportsMarketQuotes, type BankProvider, type CurrencyCode,
  type HoldingInstrument, type MarketCapabilities,
} from '@family-finance/shared';
import { t } from '../../i18n';

// Submit one feed identity. Hidden ChinaWealth or exchange fields must never
// accompany a product linked directly to the distributor.
export function instrumentCodes(draft: HoldingInstrument, bankProvider: BankProvider | null = null, bankPreviewId?: string) {
  const salesCode = isWealthType(draft.type) ? draft.salesCode?.trim().toUpperCase() : undefined;
  return {
    salesCode,
    bankProvider,
    ...(bankProvider && salesCode && bankPreviewId ? { bankPreviewId } : {}),
    symbol: bankProvider ? '' : draft.symbol.trim(),
    exchange: bankProvider ? '' : draft.exchange.trim(),
    chinaWealthRegCode: bankProvider ? '' : draft.chinaWealthRegCode ?? '',
  };
}

export function instrumentHint(
  instrument: HoldingInstrument,
  currency: CurrencyCode,
  config: MarketCapabilities | null,
  hasUnits: boolean,
) {
  const { type, symbol } = instrument;
  if (isWealthType(type)) {
    const provider = config && marketRoute(config, instrument, currency).provider;
    if (provider === 'banks') {
      const message = !hasUnits ? 'bankForm.needsUnits' : config?.autoSync ? 'bankForm.auto' : 'bankForm.onDemand';
      return { text: t(message), suggestUnits: !hasUnits };
    }
    if (!config || provider !== 'chinawealth') return { text: '', suggestUnits: false };
    const message = !hasUnits ? 'wealth.needUnits' : config.autoSync ? 'wealth.readyAuto' : 'wealth.readyManual';
    return { text: t(message), suggestUnits: !hasUnits };
  }
  if (!supportsMarketQuotes(type)) return { text: '', suggestUnits: false };
  if (instrument.currency && instrument.currency !== currency) {
    return { text: t('usd.noMarketAuto'), suggestUnits: false };
  }
  if (!config) return { text: t(type === 'gold' ? 'gold.sourceUnknown' : 'quotes.sourceUnknown'), suggestUnits: false };
  const { mode, provider } = marketRoute(config, instrument, currency);
  if (provider === 'xaus') {
    const key = !hasUnits ? 'gold.spotWeight' : config.autoSync ? 'gold.spotAuto' : 'gold.spotManual';
    const custom = config.globalProvider === 'custom' ? ' ' + t('gold.codePriority') : '';
    return { text: t(key, { currency }) + custom, suggestUnits: !hasUnits };
  }
  if (type === 'gold' && config.globalProvider !== 'custom') {
    return { text: t('gold.manual'), suggestUnits: false };
  }
  if (!supportsBuiltInPrices(type) && config.globalProvider !== 'custom') {
    return { text: t('quotes.manualOnly'), suggestUnits: false };
  }
  if (!symbol) {
    if (config.globalProvider === 'custom') {
      return { text: t(type === 'gold' ? 'gold.custom' : 'quotes.customCode'), suggestUnits: false };
    }
    const help = currency === 'CNY'
      ? t(type === 'fund' ? 'quotes.chinaFund' : 'quotes.chinaListing')
      : t('quotes.marketHelp');
    return { text: help + ' ' + t('quotes.manualCode'), suggestUnits: false };
  }
  if (!provider) {
    return { text: t(mode === 'off' ? 'quotes.noSource' : 'quotes.noRoute'), suggestUnits: false };
  }
  const key = !hasUnits ? (type === 'gold' ? 'gold.providerHint' : 'quotes.providerHint')
    : config.autoSync ? 'quotes.readyAuto' : 'quotes.readyManual';
  const text = t(key, { provider: t(`market.provider.${provider}`), currency });
  if (type !== 'gold') return { text, suggestUnits: !hasUnits };
  const hint = config.goldEnabled ? 'gold.codePriority' : 'gold.custom';
  return { text: hasUnits || config.goldEnabled ? text + ' ' + t(hint) : text, suggestUnits: !hasUnits };
}
