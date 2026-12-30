import {
  marketRoute, supportsBuiltInPrices, supportsMarketQuotes, type CurrencyCode, type HoldingInstrument, type MarketCapabilities,
} from '@family-finance/shared';
import { t } from '../../i18n';

export function instrumentHint(
  instrument: HoldingInstrument,
  currency: CurrencyCode,
  config: MarketCapabilities | null,
  hasUnits: boolean,
) {
  const { type, symbol } = instrument;
  if (type === 'bank_wealth') {
    if (!config || marketRoute(config, instrument, currency).provider !== 'chinawealth') {
      return { text: '', suggestUnits: false };
    }
    const message = !hasUnits ? 'wealth.needUnits' : config.autoSync ? 'wealth.readyAuto' : 'wealth.readyManual';
    return { text: t(message), suggestUnits: !hasUnits };
  }
  if (!supportsMarketQuotes(type)) return { text: '', suggestUnits: false };
  if (instrument.currency && instrument.currency !== currency) {
    return { text: t('usd.noMarketAuto'), suggestUnits: false };
  }
  if (!config) return { text: t('quotes.sourceUnknown'), suggestUnits: false };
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
  const { mode, provider } = marketRoute(config, instrument, currency);
  if (!provider) {
    return { text: t(mode === 'off' ? 'quotes.noSource' : 'quotes.noRoute'), suggestUnits: false };
  }
  const key = !hasUnits ? (type === 'gold' ? 'gold.providerHint' : 'quotes.providerHint')
    : config.autoSync ? 'quotes.readyAuto' : 'quotes.readyManual';
  const text = t(key, { provider: t(`market.provider.${provider}`), currency });
  return { text: type === 'gold' && hasUnits ? text + ' ' + t('gold.custom') : text, suggestUnits: !hasUnits };
}
