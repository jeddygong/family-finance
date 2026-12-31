import { GOLD_SPOT, todayInTimeZone, type MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, quote, type ProviderInput } from '../provider';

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
