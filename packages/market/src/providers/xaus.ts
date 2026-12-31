import { GOLD_SPOT, isIsoDate, todayInTimeZone, type MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, quote, ProviderError, type ProviderInput } from '../provider';

const spotSchema = z.object({
  xau: z.object({ price: z.number().finite().positive(), currency: z.string(), unit: z.literal('gram') }),
  price_as_of: z.string().datetime(),
  data_state: z.object({ status: z.string(), as_of: z.string().datetime() }),
  stale: z.boolean(),
  fx_stale: z.boolean().optional(),
});

// Apply the same age and household-date rules on a cache hit. The request
// clock starts before the network round trip, so allow a small clock skew.
export function goldSpotDate(asOf: string | undefined, now: Date, timezone: string): string | null {
  if (!asOf) return null;
  const observed = new Date(asOf);
  const age = now.getTime() - observed.getTime();
  return age >= -30_000 && age <= 15 * 60_000 ? todayInTimeZone(timezone, observed) : null;
}

// https://xaus.com/api/ — use the converted per-gram field only. The same
// response also contains USD per troy ounce and prices for unrelated assets.
export async function xaus(input: ProviderInput): Promise<MarketQuote[]> {
  const { request, now, timezone } = input;
  check(request.symbol === GOLD_SPOT.symbol && request.exchange === GOLD_SPOT.exchange, 'invalid_symbol');
  const url = new URL('https://xaus.com/api/v1/spot');
  url.search = new URLSearchParams({ currency: request.currency, unit: 'gram', compact: '1' }).toString();
  const data = spotSchema.parse(JSON.parse(await download(input, url)));
  check(data.xau.currency === request.currency, 'currency');
  check(!data.stale && data.data_state.status === 'fresh', 'stale');
  check(request.currency === 'USD' || data.fx_stale === false, 'stale');
  const observed = new Date(data.price_as_of);
  check(observed.getTime() === Date.parse(data.data_state.as_of));
  const date = goldSpotDate(data.price_as_of, now, timezone ?? 'UTC');
  check(date && date <= request.date, 'stale');
  return [quote(input, date, data.xau.price, 'spot', observed.toISOString())];
}

const historySchema = z.object({
  symbol: z.literal('XAUUSD'), interval: z.literal('daily'),
  currency: z.literal('USD'), unit: z.literal('troy_oz'),
  first_party_from: z.string().refine(isIsoDate),
  updated_at: z.string().datetime(),
  data_state: z.object({ status: z.literal('fresh'), source: z.literal('archive') }),
  points: z.array(z.object({ d: z.string().refine(isIsoDate), c: z.number().finite().positive() })).max(30),
});

const GRAMS_PER_TROY_OUNCE = 31.1034768;

/** XAUS labels sessions by their closing date (22:00 UTC). Earlier archive
 * entries are futures and the in-progress candle is not a closing price. */
export async function fetchGoldHistory(
  input: ProviderInput,
  loadRates: () => Promise<(date: string) => string | undefined>,
): Promise<MarketQuote[]> {
  const { request, now } = input;
  check(input.provider === 'xaus' && request.symbol === GOLD_SPOT.symbol &&
    request.exchange === GOLD_SPOT.exchange && isIsoDate(request.date), 'invalid_symbol');
  try {
    const url = new URL('https://xaus.com/api/v1/history?days=30&compact=1');
    const data = historySchema.parse(JSON.parse(await download(input, url)));
    const updated = Date.parse(data.updated_at);
    const age = now.getTime() - updated;
    check(age >= -30_000 && age <= 86_400_000, 'stale');
    const closes = new Map<string, number>();
    for (const { d, c } of data.points) {
      if (d < data.first_party_from || d >= request.date ||
          Date.parse(d + 'T22:00:00Z') > Math.min(updated, now.getTime())) continue;
      check(!closes.has(d) || closes.get(d) === c);
      closes.set(d, c);
    }
    if (!closes.size) return [];
    const rateFor = request.currency === 'USD' ? () => '1' : await loadRates();
    const rows: MarketQuote[] = [];
    for (const date of [...closes.keys()].sort()) {
      const rate = rateFor(date);
      if (!rate) continue;
      rows.push(quote(input, date, closes.get(date)! * Number(rate) / GRAMS_PER_TROY_OUNCE, 'close'));
    }
    return rows;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('invalid_data');
  }
}
