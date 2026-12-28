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
