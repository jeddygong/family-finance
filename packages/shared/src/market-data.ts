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
  /** Confirmed fund or bank product name, when supplied alongside the NAV. */
  fundName?: string;
  unitPrice: string;
  kind: 'close' | 'nav' | 'estimate';
  provider: string;
}

export interface MarketDataProvider {
  readonly id: string;
  getQuote(request: Readonly<QuoteRequest>): Promise<MarketQuote | null>;
}

// This is the only bridge from a future quote to a manual valuation draft.
// No automatic writes, FX conversion, prior-day fallback or estimates.
export function quoteToValuation(request: QuoteRequest, quote: MarketQuote | null) {
  if (!quote || !request.symbol.trim() || !isIsoDate(request.date) ||
      !quote.provider.trim() || (quote.kind !== 'nav' && quote.kind !== 'close') ||
      request.symbol !== quote.symbol || request.exchange !== quote.exchange ||
      request.currency !== quote.currency || request.date !== quote.date ||
      decimalUnits(quote.unitPrice) === null) return null;
  return {
    type: 'valuation' as const,
    occurredOn: quote.date,
    unitPrice: quote.unitPrice.trim(),
  };
}

/** Fixed start of the daily refresh window in the household time zone. */
export const MARKET_SYNC_TIME = '21:00';
export const MARKET_PROVIDERS = ['eastmoney', 'chinawealth', 'yahoo', 'twelve', 'alpha', 'custom'] as const;
export type MarketProviderId = (typeof MARKET_PROVIDERS)[number];
export type GlobalProvider = Exclude<MarketProviderId, 'eastmoney' | 'chinawealth'> | 'off';
export type MarketFailure = 'unavailable' | 'invalid_key' | 'quota' | 'restricted' | 'no_data' | 'currency'
  | 'invalid_symbol' | 'invalid_data' | 'stale' | 'conflict';

// Batch retry only transient failures. A missing disclosure is not a failed lookup.
export function retryableMarketFailure(error: MarketFailure | null | undefined) {
  return error === 'unavailable' || error === 'conflict' || error === 'stale' || error === 'restricted';
}
export type FundPreview =
  | { ok: true; symbol: string; name: string; unitPrice: string; date: string }
  | { ok: false; error: MarketFailure | 'disabled' };
export type ChinaWealthPreview =
  | { ok: true; prodRegCode: string; name: string; subShareCodes: string[] }
  | { ok: false; error: MarketFailure | 'disabled' };
export type MarketKeyProvider = 'twelve' | 'alpha' | 'custom';
export interface MarketQuota {
  used: number;
  limit: number;
  perMinute: number;
}
export interface MarketSettings {
  chinaEnabled: boolean;
  chinaWealthEnabled?: boolean;
  chinaWealthAvailable?: boolean;
  globalProvider: GlobalProvider;
  autoSync: boolean;
  customAvailable: boolean;
  keys: Record<MarketKeyProvider, boolean>;
  quotas: Record<MarketProviderId, MarketQuota>;
  lastSyncAt: string | null;
  version: number;
}
// Public subset for authenticated members. Credentials and quotas stay admin-only.
export type MarketCapabilities = Pick<MarketSettings, 'chinaEnabled' | 'chinaWealthEnabled' | 'globalProvider' | 'autoSync'>;

export interface MarketSettingsInput {
  yahooAuthorized?: boolean;
  version: number;
  chinaEnabled: boolean;
  chinaWealthEnabled?: boolean;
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
