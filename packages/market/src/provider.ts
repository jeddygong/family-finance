import {
  addDays, exchangeCode, nowStampInTimeZone, quoteToValuation, usExchanges,
  type MarketFailure, type MarketProviderId, type MarketQuote, type QuoteRequest,
} from '@family-finance/shared';

export interface ProviderInput {
  provider: MarketProviderId;
  request: Readonly<QuoteRequest>;
  now: Date;
  /** Used locally to assign a household date to a spot observation. */
  timezone?: string;
  apiKey?: string;
  chinaWealthSignKey?: string;
  cmbAuthSn?: string;
  customUrl?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}

/** A dated omission breaks the chain of published prices. It is never a valuation. */
export type QuoteObservation = MarketQuote | { date: string; kind: 'missing'; unitPrice?: never };

// Never include a provider response, URL, credentials or nested network error.
export class ProviderError extends Error {
  constructor(readonly code: MarketFailure) {
    super(code);
  }
}

export function check(condition: unknown, code: MarketFailure = 'invalid_data'): asserts condition {
  if (!condition) throw new ProviderError(code);
}

export function quote(
  { provider, request }: ProviderInput,
  date: string,
  value: string | number,
  kind: 'close' | 'nav' | 'spot' = 'close',
  asOf?: string,
): MarketQuote {
  const unitPrice = typeof value === 'number'
    ? value.toFixed(8).replace(/\.?0+$/, '') : value.trim();
  const { symbol, exchange, currency } = request;
  const result = { provider, symbol, exchange, currency, date, unitPrice, kind, ...(asOf ? { asOf } : {}) };
  check(Number(unitPrice) > 0 && quoteToValuation({ ...request, date }, result));
  return result;
}

// Some feeds publish a changing daily bar during trading. For known exchanges
// allow time for the closing auction and delayed reporting. Else wait overnight.
export function completedDate(input: ProviderInput, timezone: string, usMarket = false): string {
  const local = nowStampInTimeZone(timezone, input.now);
  const day = local.slice(0, 10);
  if (usMarket && local.slice(11, 16) >= '17:00') return day;
  return addDays(day, -1);
}

export const usZones = new Set(['America/New_York', 'US/Eastern']);

export function checkMarket(expected: string, ...actual: (string | undefined)[]) {
  if (!expected) return;
  check(actual.some((value) => value &&
    (exchangeCode(value) === expected || (expected === 'US' && usExchanges.has(exchangeCode(value))))), 'invalid_symbol');
}
