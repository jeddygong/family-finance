import { alphaInstrument, type MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, completedDate, ProviderError, quote, usZones, type ProviderInput } from '../provider';

export async function alpha(input: ProviderInput): Promise<MarketQuote[]> {
  const { symbol, exchange, currency } = input.request;
  check(input.apiKey, 'invalid_key');
  // TIME_SERIES_DAILY lacks a currency field. Only accept unqualified US
  // symbols on the USD market and verify the exchange time zone in the reply.
  check(currency === 'USD', 'currency');
  check(alphaInstrument(symbol, exchange), 'invalid_symbol');
  const url = new URL('https://www.alphavantage.co/query');
  url.search = new URLSearchParams({ function: 'TIME_SERIES_DAILY', symbol, apikey: input.apiKey }).toString();
  const data = JSON.parse(await download(input, url));
  if (data.Note || data.Information) {
    const message = String(data.Note || data.Information);
    if (/limit|frequency|quota/i.test(message)) throw new ProviderError('quota');
    throw new ProviderError('invalid_key');
  }
  check(!data['Error Message'], /api.?key/i.test(data['Error Message']) ? 'invalid_key' : 'invalid_symbol');
  const meta = data['Meta Data'];
  check(meta?.['2. Symbol']?.toUpperCase() === symbol.toUpperCase(), 'invalid_symbol');
  const zone = meta['5. Time Zone'];
  check(usZones.has(zone), 'currency');
  const last = completedDate(input, zone, true);
  const rows = z.record(z.object({ '4. close': z.string() })).parse(data['Time Series (Daily)']);
  return Object.entries(rows).filter(([day]) => day <= last).map(([day, row]) =>
    quote(input, day, row['4. close']));
}
