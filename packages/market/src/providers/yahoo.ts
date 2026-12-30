import { exchangeCode as market, todayInTimeZone, type MarketQuote } from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, checkMarket, quote, type ProviderInput } from '../provider';

const yahooSuffix: Record<string, string> = {
  XHKG: 'HK', XSHG: 'SS', XSHE: 'SZ', XLON: 'L', XTKS: 'T', XTAI: 'TW',
  XASX: 'AX', XTSE: 'TO', XETR: 'DE', XPAR: 'PA',
};
const yahooSchema = z.object({
  meta: z.object({
    symbol: z.string(), currency: z.string(), exchangeTimezoneName: z.string(),
    exchangeName: z.string(), fullExchangeName: z.string().optional(),
    dataGranularity: z.literal('1d').optional(), priceHint: z.number().int().min(0).max(8).optional(),
    currentTradingPeriod: z.object({ regular: z.object({ end: z.number().int() }) }).optional(),
    regularMarketTime: z.number().int().optional(),
  }),
  timestamp: z.array(z.number().int()),
  indicators: z.object({ quote: z.array(z.object({ close: z.array(z.number().nullable()) })).length(1) }),
});

export async function yahoo(input: ProviderInput): Promise<MarketQuote[]> {
  const { symbol, exchange, currency } = input.request;
  const suffix = yahooSuffix[market(exchange)];
  const ticker = symbol.toUpperCase() + (suffix && !symbol.includes('.') ? '.' + suffix : '');
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}`);
  url.search = 'range=1mo&interval=1d';
  const { chart } = JSON.parse(await download(input, url));
  check(!chart?.error && chart?.result?.length === 1, 'no_data');
  const { meta, timestamp, indicators } = yahooSchema.parse(chart.result[0]);
  check(ticker === meta.symbol.toUpperCase(), 'invalid_symbol');
  checkMarket(market(exchange), meta.exchangeName, meta.fullExchangeName);
  check(meta.currency === currency, 'currency'); // GBp is not GBP.
  const closes = indicators.quote[0]!.close;
  check(timestamp.length === closes.length);
  const zone = meta.exchangeTimezoneName;
  const today = todayInTimeZone(zone, input.now);
  const end = meta.currentTradingPeriod?.regular.end;
  const closed = end && todayInTimeZone(zone, new Date(end * 1000)) === today &&
    input.now.getTime() >= (end + 900) * 1000 && (meta.regularMarketTime ?? 0) >= end;
  return timestamp.flatMap((time, i) => {
    const date = todayInTimeZone(zone, new Date(time * 1000));
    const value = closes[i];
    if (value == null || date > today || (date === today && !closed)) return [];
    const price = meta.priceHint === undefined ? value : Number(value.toFixed(meta.priceHint));
    return [quote(input, date, price)];
  });
}
