import type { MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, quote, type ProviderInput } from '../provider';

const customSchema = z.object({
  symbol: z.string(), exchange: z.string(), currency: z.string(),
  date: z.string(), unitPrice: z.string(), kind: z.enum(['close', 'nav']),
});

export async function custom(input: ProviderInput): Promise<MarketQuote[]> {
  // The endpoint is configured by the server operator only. No client-supplied
  // URL, URL substitution, redirect or transmission of portfolio details.
  check(input.customUrl, 'unavailable');
  const url = new URL(input.customUrl);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.hash, 'unavailable');
  const { symbol, exchange, currency, date } = input.request;
  for (const [key, value] of Object.entries({ symbol, exchange, currency, date })) url.searchParams.set(key, value);
  const data = JSON.parse(await download(input, url, input.apiKey ? 'Bearer ' + input.apiKey : undefined));
  const rows = z.array(customSchema).parse(Array.isArray(data) ? data : [data]);
  return rows.map((row) => {
    check(symbol === row.symbol && exchange === row.exchange, 'invalid_symbol');
    check(currency === row.currency, 'currency');
    return quote(input, row.date, row.unitPrice, row.kind);
  });
}
