import type { CurrencyCode } from './constants';
import { isIsoDate } from './date';
import { decimalUnits } from './valuation';

// Provider boundary only. Never pass portfolio records, quantities or credentials
// through this contract. The adapter maps the instrument to its own identifier.
export interface QuoteRequest {
  symbol: string;
  exchange: string;
  currency: CurrencyCode;
  /** Market / NAV date, independent of the time at which data becomes available. */
  date: string;
}

export interface MarketQuote extends QuoteRequest {
  /** A prior NAV/trading date in this series. Null marks a known gap, omitted at the window edge. */
  previousQuoteDate?: string | null;
  /** Confirmed fund or bank product name, when supplied alongside the NAV. */
  fundName?: string;
  /** UTC observation timestamp for intraday spot prices. */
  asOf?: string;
  unitPrice: string;
  kind: 'close' | 'nav' | 'spot' | 'estimate';
  provider: string;
}

export interface MarketDataProvider {
  readonly id: string;
  getQuote(request: Readonly<QuoteRequest>): Promise<MarketQuote | null>;
}

// Gold has one per-gram spot identity, independent of any local product code.
export const GOLD_SPOT = { symbol: 'XAU', exchange: 'GRAM' } as const;

// Only the dedicated gold feed may supply intraday observations.
export function quoteToValuation(request: QuoteRequest, quote: MarketQuote | null) {
  if (!quote || !request.symbol.trim() || !isIsoDate(request.date) ||
      !quote.provider.trim() ||
      request.symbol !== quote.symbol || request.exchange !== quote.exchange ||
      request.currency !== quote.currency || request.date !== quote.date ||
      decimalUnits(quote.unitPrice) === null) return null;
  if (quote.provider === 'xaus') {
    if (request.symbol !== GOLD_SPOT.symbol || request.exchange !== GOLD_SPOT.exchange ||
        Number(quote.unitPrice) <= 0) return null;
    if (quote.kind === 'spot') {
      if (!quote.asOf || !Number.isFinite(Date.parse(quote.asOf))) return null;
    } else if (quote.kind !== 'close' || quote.asOf !== undefined) return null;
  } else if (quote.kind !== 'nav' && quote.kind !== 'close') return null;
  return {
    type: 'valuation' as const,
    occurredOn: quote.date,
    unitPrice: quote.unitPrice.trim(),
  };
}

/** Fixed start of the daily refresh window in the household time zone. */
export const MARKET_SYNC_TIME = '21:00';
export const MARKET_PROVIDERS = ['eastmoney', 'chinawealth', 'banks', 'xaus', 'yahoo', 'twelve', 'alpha', 'custom'] as const;
export type MarketProviderId = (typeof MARKET_PROVIDERS)[number];
export type GlobalProvider = Exclude<MarketProviderId, 'eastmoney' | 'chinawealth' | 'banks' | 'xaus'> | 'off';
export type MarketFailure = 'unavailable' | 'invalid_key' | 'quota' | 'restricted' | 'no_data' | 'currency'
  | 'invalid_symbol' | 'invalid_data' | 'stale' | 'conflict' | 'fx_unavailable';

// Batch retry only transient failures. A missing disclosure is not a failed lookup.
export function retryableMarketFailure(error: MarketFailure | null | undefined) {
  return error === 'unavailable' || error === 'fx_unavailable' || error === 'conflict' || error === 'stale' || error === 'restricted';
}
export type FundPreview =
  | { ok: true; symbol: string; name: string; unitPrice: string; date: string; usdCnyRate?: string }
  | { ok: false; error: MarketFailure | 'disabled' };
export type ChinaWealthPreview =
  | { ok: true; prodRegCode: string; name: string; subShareCodes: string[] }
  | { ok: false; error: MarketFailure | 'disabled' };
export const BANK_PROVIDERS = ['icbc', 'cmb'] as const;
export type BankProvider = (typeof BANK_PROVIDERS)[number];
/** Bank-published fields only. The holding's display name and accounting price are independent. */
export interface BankProductSnapshot {
  ok: true;
  bank: BankProvider;
  salesCode: string;
  name: string;
  currency: 'CNY' | 'USD';
  prodRegCode?: string;
  issuer?: string;
  risk?: string;
  style?: string;
  subShareCodes: string[];
  subShareCode?: string;
  unitPrice?: string;
  date?: string;
}
export type BankPreview =
  | (BankProductSnapshot & { shareLookupFailed?: boolean; usdCnyRate?: string; previewId?: string })
  | { ok: false; error: MarketFailure | 'disabled' };

export type ChinaLookupInput =
  | { provider: 'eastmoney'; type: 'fund' | 'stock' | 'etf'; symbol: string }
  | { provider: 'banks'; bank: BankProvider; salesCode: string }
  | { provider: 'chinawealth'; prodRegCode: string; currency: 'CNY' | 'USD'; subShareCode?: string };

export type ChinaLookupResult =
  | { ok: false; error: MarketFailure | 'disabled' }
  | { ok: true; kind: 'quote'; symbol: string; name?: string; unitPrice: string; date: string; currency: 'CNY' | 'USD' }
  | { ok: true; kind: 'bank'; product: BankProductSnapshot }
  | { ok: true; kind: 'shares'; prodRegCode: string; name: string; subShareCodes: string[] };

/** Only merge observations from the same product. The caller checks institution identity. */
export function mergeBankProduct(
  previous: BankProductSnapshot | null | undefined,
  preview: Extract<BankPreview, { ok: true }>,
): BankProductSnapshot {
  const { bank, salesCode, name, currency, prodRegCode } = preview;
  const old = previous?.bank === bank && previous.salesCode === salesCode && previous.currency === currency &&
    !(previous.prodRegCode && prodRegCode && previous.prodRegCode !== prodRegCode) ? previous : undefined;
  const subShareCodes = preview.shareLookupFailed || !preview.subShareCodes.length
    ? [...new Set([...(old?.subShareCodes ?? []), ...preview.subShareCodes])]
    : [...preview.subShareCodes];
  const selected = preview.subShareCode ?? old?.subShareCode;
  const nav = preview.date && preview.unitPrice && (!old?.date || preview.date >= old.date) ? preview : old;
  // Do not persist a temporary preview ID, request errors, or the conversion rate.
  return {
    ok: true, bank, salesCode, name, currency,
    prodRegCode: prodRegCode ?? old?.prodRegCode,
    issuer: preview.issuer ?? old?.issuer,
    style: preview.style ?? old?.style,
    risk: preview.risk ?? old?.risk,
    subShareCodes, subShareCode: selected && subShareCodes.includes(selected) ? selected : undefined,
    ...(nav?.unitPrice && nav.date && { date: nav.date, unitPrice: nav.unitPrice }),
  };
}

export type MarketKeyProvider = 'twelve' | 'alpha' | 'custom';
export interface MarketQuota {
  used: number;
  limit: number;
  perMinute: number;
}
export interface MarketSettings {
  chinaEnabled: boolean;
  chinaWealthEnabled?: boolean;
  bankEnabled?: boolean;
  chinaWealthAvailable?: boolean;
  cmbAvailable?: boolean;
  goldEnabled?: boolean;
  globalProvider: GlobalProvider;
  autoSync: boolean;
  customAvailable: boolean;
  keys: Record<MarketKeyProvider, boolean>;
  quotas: Record<MarketProviderId, MarketQuota>;
  lastSyncAt: string | null;
  version: number;
}
// Public subset for authenticated members. Credentials and quotas stay admin-only.
export type MarketCapabilities = Pick<MarketSettings, 'chinaEnabled' | 'chinaWealthEnabled' | 'bankEnabled' | 'cmbAvailable' | 'goldEnabled' | 'globalProvider' | 'autoSync'>;

export interface MarketSettingsInput {
  yahooAuthorized?: boolean;
  version: number;
  chinaEnabled: boolean;
  chinaWealthEnabled?: boolean;
  bankEnabled?: boolean;
  goldEnabled?: boolean;
  globalProvider: GlobalProvider;
  autoSync: boolean;
  // Omit to keep an existing key, null to explicitly remove it.
  keys?: Partial<Record<MarketKeyProvider, string | null>>;
}
export interface MarketTestInput {
  yahooAuthorized?: boolean;
  provider: MarketProviderId;
  apiKey?: string | null;
}
export interface MarketTestResult {
  ok: boolean;
  subShareCode?: string;
  error?: MarketFailure;
  date?: string;
  symbol?: string;
  unitPrice?: string;
  currency?: CurrencyCode;
}
export interface HoldingMarketStatus {
  provider: MarketProviderId | null;
  mode: 'manual' | 'missing_units' | 'off' | 'unsupported' | 'ready' | 'settled';
  autoSync: boolean;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  quoteDate: string | null;
  /** A successful check can leave a manually entered or deleted valuation untouched. */
  quoteApplied?: boolean;
  /** Provider-wide access restriction, in UTC. */
  pausedUntil?: string;
  error: MarketFailure | null;
}
export interface MarketSyncItem {
  holdingId: string;
  status: 'updated' | 'unchanged' | 'failed' | 'manual';
  error?: MarketFailure;
  date?: string;
  cached?: boolean;
}
export interface MarketSyncResult {
  items: MarketSyncItem[];
}
