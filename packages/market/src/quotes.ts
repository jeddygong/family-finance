import {
  daysBetween, GOLD_SPOT, isIsoDate, mainlandListing, MAX_QUOTE_GAP_DAYS, type CurrencyCode, type FundPreview,
  type HoldingInstrument, type MarketProviderId, type MarketQuota, type MarketQuote, type QuoteRequest,
} from '@family-finance/shared';
import { check, ProviderError, type ProviderInput, type QuoteObservation } from './provider';
import { banks } from './providers/banks';
import { alpha } from './providers/alpha';
import { chinaWealth } from './providers/chinawealth';
import { custom } from './providers/custom';
import { eastmoney } from './providers/eastmoney';
import { twelve } from './providers/twelve';
import { xaus } from './providers/xaus';
import { yahoo } from './providers/yahoo';

interface Provider {
  fetch: (input: ProviderInput, limit: number) => Promise<QuoteObservation[]>;
  limits: Pick<MarketQuota, 'limit' | 'perMinute'>;
  sample: { symbol: string; currency?: CurrencyCode; exchange?: string };
}

// Local limits cover probes and failures. The server accounts for each request.
const providers: Record<MarketProviderId, Provider> = {
  eastmoney: { fetch: eastmoney, limits: { limit: 500, perMinute: 10 }, sample: { symbol: '000001', currency: 'CNY' } },
  banks: {
    fetch: banks, limits: { limit: 500, perMinute: 8 },
    sample: { symbol: '23GS8689', exchange: 'icbc', currency: 'USD' },
  },
  chinawealth: {
    fetch: chinaWealth, limits: { limit: 500, perMinute: 4 },
    sample: { symbol: 'Z7001626000529', exchange: '133064A', currency: 'CNY' },
  },
  xaus: { fetch: xaus, limits: { limit: 500, perMinute: 4 }, sample: GOLD_SPOT },
  yahoo: { fetch: yahoo, limits: { limit: 200, perMinute: 10 }, sample: { symbol: 'IBM', currency: 'USD' } },
  twelve: { fetch: twelve, limits: { limit: 800, perMinute: 8 }, sample: { symbol: 'AAPL', currency: 'USD' } },
  alpha: { fetch: alpha, limits: { limit: 25, perMinute: 5 }, sample: { symbol: 'IBM', currency: 'USD' } },
  custom: { fetch: custom, limits: { limit: 800, perMinute: 20 }, sample: { symbol: 'IBM' } },
};

export function providerLimits(provider: MarketProviderId): Readonly<Provider['limits']> {
  return providers[provider].limits;
}

export function sampleQuoteRequest(provider: MarketProviderId, currency: CurrencyCode, date: string): QuoteRequest {
  const sample = providers[provider].sample;
  return { symbol: sample.symbol, exchange: sample.exchange ?? '', currency: sample.currency ?? currency, date };
}

export function quoteIdentity(provider: MarketProviderId, instrument: HoldingInstrument) {
  if (provider === 'banks') return { symbol: instrument.salesCode ?? '', exchange: instrument.bankProvider ?? '' };
  if (provider === 'xaus') return { ...GOLD_SPOT };
  const { symbol, exchange } = instrument;
  // The provider's two-part identity includes the share class in every cache key.
  if (provider === 'chinawealth') return { symbol: instrument.chinaWealthRegCode ?? '', exchange: symbol };
  return { symbol, exchange: provider === 'eastmoney' ? mainlandListing(instrument) ?? exchange : exchange };
}

export function fundPreview(quotes: readonly MarketQuote[]): FundPreview {
  const latest = quotes.at(-1);
  if (!latest?.fundName || latest.kind !== 'nav') return { ok: false, error: 'no_data' };
  const { symbol, fundName: name, date, unitPrice } = latest;
  return { ok: true, symbol, name, date, unitPrice };
}

export async function fetchMarketQuotes(input: ProviderInput): Promise<MarketQuote[]> {
  try {
    check(Object.hasOwn(providers, input.provider), 'unavailable');
    const { symbol, exchange, date } = input.request;
    check(isIsoDate(date));
    check(/^[A-Za-z0-9^][A-Za-z0-9._^/-]{0,31}$/.test(symbol), 'invalid_symbol');
    const listed = exchange === 'XSHG' || exchange === 'XSHE';
    const fund = input.provider === 'eastmoney' && (!listed || !!mainlandListing({ type: 'etf', symbol, exchange }));
    const usePublicationDates = input.provider === 'chinawealth' || input.provider === 'banks' || fund;
    const limit = usePublicationDates ? 30 : 5;
    const rows = await providers[input.provider].fetch(input, limit);
    const byDate = new Map<string, QuoteObservation>();
    for (const row of rows) {
      if (row.date > date) continue;
      const prior = byDate.get(row.date);
      check(!prior || (prior.unitPrice === row.unitPrice && prior.kind === row.kind));
      byDate.set(row.date, row);
    }
    // Only consecutive rows in this instrument's own history establish a
    // publication interval. Do not bridge explicit gaps or join separate fetches.
    const ordered = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-limit);
    const quotes: MarketQuote[] = [];
    for (const [index, row] of ordered.entries()) {
      if (row.kind === 'missing') continue;
      const prior = ordered[index - 1];
      if (usePublicationDates && prior) {
        row.previousQuoteDate = prior.kind === row.kind && daysBetween(prior.date, row.date) <= MAX_QUOTE_GAP_DAYS
          ? prior.date : null;
      }
      quotes.push(row);
    }
    const latest = quotes.at(-1);
    check(latest, 'no_data');
    check(daysBetween(latest.date, date) <= 10, 'stale');
    return quotes;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('invalid_data');
  }
}
