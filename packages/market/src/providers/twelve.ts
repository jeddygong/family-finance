import { exchangeCode as market, usExchanges, type MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { checkStatus, download } from '../http';
import { check, checkMarket, completedDate, ProviderError, quote, usZones, type ProviderInput } from '../provider';

const twelveSchema = z.object({
  meta: z.object({
    symbol: z.string(), interval: z.literal('1day'), currency: z.string(),
    exchange_timezone: z.string(), exchange: z.string(), mic_code: z.string().optional(),
  }),
  values: z.array(z.object({ datetime: z.string(), close: z.string() })),
});

export async function twelve(input: ProviderInput): Promise<MarketQuote[]> {
  const { symbol, exchange, currency } = input.request;
  check(input.apiKey, 'invalid_key');
  const url = new URL('https://api.twelvedata.com/time_series');
  url.search = new URLSearchParams({ symbol, interval: '1day', adjust: 'none', outputsize: '8' }).toString();
  const mic = market(exchange);
  if (mic === 'US') url.searchParams.set('country', 'US');
  else if (mic) {
    if (/^X[A-Z0-9]{3}$/.test(mic) || mic === 'ARCX') url.searchParams.set('mic_code', mic);
    else url.searchParams.set('exchange', exchange);
  }
  const data = JSON.parse(await download(input, url, 'apikey ' + input.apiKey));
  if (data?.status === 'error') {
    checkStatus(Number(data.code), true);
    throw new ProviderError('invalid_data');
  }
  const { meta, values } = twelveSchema.parse(data);
  check(meta.symbol.toUpperCase() === symbol.toUpperCase(), 'invalid_symbol');
  checkMarket(mic, meta.exchange, meta.mic_code);
  check(meta.currency === currency, 'currency');
  const last = completedDate(input, meta.exchange_timezone, usZones.has(meta.exchange_timezone)
    && usExchanges.has(market(meta.mic_code || meta.exchange)));
  return values.filter((row) => row.datetime <= last).map((row) => quote(input, row.datetime, row.close));
}
