import type { CurrencyCode } from './constants';
import type { HoldingType } from './types';
import type { BankProvider, HoldingMarketStatus, MarketCapabilities } from './market-data';

export interface HoldingInstrument {
  type: HoldingType;
  symbol: string;
  exchange: string;
  chinaWealthRegCode?: string;
  bankProvider?: BankProvider | null;
  salesCode?: string;
  currency?: CurrencyCode;
}

// Only recognize exact bank names. A branch label or arbitrary text must never
// cause a saved sales reference to be sent to an unrelated distributor.
export function bankForInstitution(name: string): BankProvider | undefined {
  const key = name.trim().replace(/\s+/gu, '').toUpperCase();
  if (['招商银行', '招商银行股份有限公司', '招行', 'CMB', 'CMBBANK', 'CHINAMERCHANTSBANK'].includes(key)) return 'cmb';
  if (['工商银行', '中国工商银行', '中国工商银行股份有限公司', '工行', 'ICBC', 'INDUSTRIALANDCOMMERCIALBANKOFCHINA'].includes(key)) return 'icbc';
}

/** A sales reference stays local until the holding is linked to a bank. */
export function isBankSalesCode(value: string) {
  return /^[A-Z0-9][A-Z0-9._-]{0,31}$/.test(value);
}

export function isChinaWealthRegCode(value: string) {
  return /^[A-Z][0-9]{13}$/.test(value);
}

export function isChinaWealthShareCode(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,31}$/.test(value);
}

export function isWealthType(type: HoldingType) {
  return type === 'bank_wealth' || type === 'usd_wealth';
}

export function supportsChinaWealth(type: HoldingType, currency: CurrencyCode, base: CurrencyCode) {
  return base === 'CNY' && isWealthType(type) &&
    (currency === 'USD' || (type === 'bank_wealth' && currency === 'CNY'));
}

export function isBankLink(holding: Partial<HoldingInstrument>, base: CurrencyCode) {
  return !!holding.type && supportsChinaWealth(holding.type, holding.currency ?? (holding.type === 'usd_wealth' ? 'USD' : base), base) &&
    (holding.bankProvider === 'icbc' || holding.bankProvider === 'cmb') &&
    !holding.chinaWealthRegCode && isBankSalesCode(holding.salesCode ?? '');
}

export function isChinaWealthLink(holding: Partial<HoldingInstrument>, currency: CurrencyCode) {
  const quoteCurrency = holding.currency ?? (holding.type === 'usd_wealth' ? 'USD' : currency);
  return !!holding.type && supportsChinaWealth(holding.type, quoteCurrency, currency) &&
    isChinaWealthRegCode(holding.chinaWealthRegCode ?? '') && isChinaWealthShareCode(holding.symbol ?? '');
}

// Generic exchange / symbol routing never sends manual bank reference codes.
export function supportsMarketQuotes(type: HoldingType) {
  return !isWealthType(type);
}

export function supportsBuiltInPrices(type: HoldingType) {
  return type === 'stock' || type === 'fund' || type === 'etf';
}

const aliases: Record<string, string> = {
  NASDAQ: 'XNAS', NMS: 'XNAS', NGM: 'XNAS', NCM: 'XNAS',
  NYSE: 'XNYS', NYQ: 'XNYS', AMEX: 'XASE', ASE: 'XASE',
  ARCA: 'ARCX', NYSEARCA: 'ARCX', PCX: 'ARCX',
  HK: 'XHKG', HKG: 'XHKG', HKEX: 'XHKG', SH: 'XSHG', SS: 'XSHG', SSE: 'XSHG', SHH: 'XSHG',
  SZ: 'XSHE', SZSE: 'XSHE', SHZ: 'XSHE', LSE: 'XLON', TSE: 'XTKS', JPX: 'XTKS',
  TWSE: 'XTAI', TAI: 'XTAI', ASX: 'XASX', TSX: 'XTSE', TOR: 'XTSE',
  XETRA: 'XETR', GER: 'XETR', PAR: 'XPAR',
};
export const usExchanges = new Set(['XNAS', 'XNYS', 'XASE', 'ARCX', 'BATS']);

export function exchangeCode(exchange: string) {
  const name = exchange.toUpperCase().replaceAll(' ', '');
  return aliases[name] ?? name;
}

export function alphaInstrument(symbol: string, exchange: string) {
  const mic = exchangeCode(exchange);
  return /^[a-z]{1,6}$/i.test(symbol) && (!mic || mic === 'US' || usExchanges.has(mic));
}

// The same six digits may identify both an OTC fund and an exchange listing.
// Never route by prefix alone. Avoid B shares, indices and unrecognized venues.
export function mainlandListing(holding: HoldingInstrument) {
  const { symbol, type } = holding;
  const market = holding.exchange.toUpperCase();
  if (type !== 'stock' && type !== 'etf') return undefined;
  const sh = type === 'stock' ? /^6[08]\d{4}$/ : /^5[168]\d{4}$/;
  const sz = type === 'stock' ? /^(?:00|30)\d{4}$/ : /^15\d{4}$/;
  if (sh.test(symbol) && ['', 'CN', 'SH', 'SS', 'SSE', 'XSHG'].includes(market)) return 'XSHG';
  if (sz.test(symbol) && ['', 'CN', 'SZ', 'SZSE', 'XSHE'].includes(market)) return 'XSHE';
  return undefined;
}

// The form and the scheduler must agree on routing. A matching provider can
// attempt a lookup, but only its response can confirm coverage and currency.
export function marketRoute(
  config: Omit<MarketCapabilities, 'autoSync'>,
  holding: HoldingInstrument,
  currency: CurrencyCode,
): Pick<HoldingMarketStatus, 'mode' | 'provider'> {
  const { type, symbol, exchange } = holding;
  if (isBankLink(holding, currency)) {
    return config.bankEnabled && (holding.bankProvider !== 'cmb' || config.cmbAvailable !== false)
      ? { mode: 'ready', provider: 'banks' }
      : { mode: 'off', provider: null };
  }
  if (isChinaWealthLink(holding, currency)) {
    return config.chinaWealthEnabled
      ? { mode: 'ready', provider: 'chinawealth' }
      : { mode: 'off', provider: null };
  }
  if (!supportsMarketQuotes(type) || (holding.currency && holding.currency !== currency)) {
    return { mode: 'manual', provider: null };
  }
  // Preserve an explicitly coded custom per-gram feed. XAUS requires no code.
  if (type === 'gold' && config.goldEnabled && !(config.globalProvider === 'custom' && symbol.trim())) {
    return { mode: 'ready', provider: 'xaus' };
  }
  if (!symbol.trim()) return { mode: 'manual', provider: null };
  const china = currency === 'CNY' && (!!mainlandListing(holding) ||
    (type === 'fund' && /^\d{6}$/.test(symbol) && ['', 'CN', 'EASTMONEY'].includes(exchange.toUpperCase())));
  if (china && config.chinaEnabled) return { mode: 'ready', provider: 'eastmoney' };
  const provider = config.globalProvider;
  if (provider === 'custom') return { mode: 'ready', provider };
  if (!supportsBuiltInPrices(type)) return { mode: 'unsupported', provider: null };
  if (china) return { mode: 'off', provider: null };
  if (provider === 'off') {
    const mainland = currency === 'CNY' && config.chinaEnabled &&
      (exchange ? ['CN', 'EASTMONEY', 'XSHG', 'XSHE'].includes(exchangeCode(exchange)) : /^\d{6}$/.test(symbol));
    return { mode: mainland ? 'unsupported' : 'off', provider: null };
  }
  if (provider === 'alpha' && (currency !== 'USD' || !alphaInstrument(symbol, exchange))) {
    return { mode: 'unsupported', provider: null };
  }
  return { mode: 'ready', provider };
}
