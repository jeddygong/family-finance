import {
  addDays,
  isIsoDate,
  nowStampInTimeZone,
  quoteToValuation,
  todayInTimeZone,
  type MarketFailure,
  type MarketProviderId,
  type MarketQuote,
  type QuoteRequest,
} from '@family-finance/shared';
import { z } from 'zod';

interface ProviderInput {
  provider: MarketProviderId;
  request: QuoteRequest;
  now: Date;
  apiKey?: string;
  customUrl?: string;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
}

// Never include a provider response, URL, credentials or nested network error.
export class ProviderError extends Error {
  constructor(readonly code: MarketFailure) {
    super(code);
  }
}

function check(condition: unknown, code: MarketFailure = 'invalid_data'): asserts condition {
  if (!condition) throw new ProviderError(code);
}

function checkStatus(status: number, authenticated: boolean) {
  check(status !== 429, 'quota');
  check(status !== 401 && status !== 403, authenticated ? 'invalid_key' : 'unavailable');
  check(status !== 400, 'invalid_symbol');
  check(status !== 404, 'no_data');
  check(status >= 200 && status < 300, 'unavailable');
}

async function download(input: ProviderInput, url: URL, authorization?: string): Promise<string> {
  const signal = AbortSignal.timeout(8_000);
  const limit = input.provider === 'eastmoney' ? 3 * 1024 * 1024 : 512 * 1024;
  const controller = new AbortController();
  try {
    const response = await (input.fetcher ?? fetch)(url, {
      headers: authorization ? { Authorization: authorization } : {},
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.any([signal, controller.signal, ...(input.signal ? [input.signal] : [])]),
    });
    checkStatus(response.status, Boolean(authorization) || input.provider === 'alpha');
    check(response.body && Number(response.headers.get('content-length')) <= limit);
    // Bound decompressed data as well, even for streaming responses.
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      check(size <= limit);
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size).toString('utf8');
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('unavailable');
  } finally {
    controller.abort();
  }
}

function quote(
  { provider, request }: ProviderInput,
  date: string,
  value: string | number,
  kind: 'close' | 'nav' = 'close',
): MarketQuote {
  const unitPrice = typeof value === 'number'
    ? value.toFixed(8).replace(/\.?0+$/, '') : value.trim();
  const { symbol, exchange, currency } = request;
  const result = { provider, symbol, exchange, currency, date, unitPrice, kind };
  check(Number(unitPrice) > 0 && quoteToValuation({ ...request, date }, result));
  return result;
}

// Some feeds publish a changing daily bar during trading. For known exchanges
// allow time for the closing auction and delayed reporting. Else wait overnight.
function completedDate(input: ProviderInput, timezone: string, usMarket = false): string {
  const local = nowStampInTimeZone(timezone, input.now);
  const day = local.slice(0, 10);
  if (usMarket && local.slice(11, 16) >= '17:00') return day;
  return addDays(day, -1);
}

const aliases: Record<string, string> = {
  NASDAQ: 'XNAS', NMS: 'XNAS', NGM: 'XNAS', NCM: 'XNAS',
  NYSE: 'XNYS', NYQ: 'XNYS', AMEX: 'XASE', ASE: 'XASE',
  ARCA: 'ARCX', NYSEARCA: 'ARCX', PCX: 'ARCX',
  HK: 'XHKG', HKG: 'XHKG', HKEX: 'XHKG', SS: 'XSHG', SSE: 'XSHG', SHH: 'XSHG',
  SZ: 'XSHE', SZSE: 'XSHE', SHZ: 'XSHE', LSE: 'XLON', TSE: 'XTKS', JPX: 'XTKS',
  TWSE: 'XTAI', TAI: 'XTAI', ASX: 'XASX', TSX: 'XTSE', TOR: 'XTSE',
  XETRA: 'XETR', GER: 'XETR', PAR: 'XPAR',
};
const usExchanges = new Set(['XNAS', 'XNYS', 'XASE', 'ARCX', 'BATS']);
const usZones = new Set(['America/New_York', 'US/Eastern']);

function market(exchange: string) {
  const name = exchange.toUpperCase().replaceAll(' ', '');
  return aliases[name] ?? name;
}

function checkMarket(expected: string, ...actual: (string | undefined)[]) {
  if (!expected) return;
  check(actual.some((value) => value &&
    (market(value) === expected || (expected === 'US' && usExchanges.has(market(value))))), 'invalid_symbol');
}

async function mainlandCloses(input: ProviderInput) {
  const { exchange, symbol, date } = input.request;
  const shanghai = exchange === 'XSHG';
  const venue = shanghai ? 1 : 0;
  check((shanghai ? /^(?:60|68|51|56|58)\d{4}$/ : /^(?:00|30|15)\d{4}$/).test(symbol), 'invalid_symbol');
  const url = new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get');
  url.search = new URLSearchParams({
    secid: venue + '.' + symbol, klt: '101', fqt: '0', lmt: '8', end: date.replaceAll('-', ''),
    fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
  }).toString();
  const { data } = JSON.parse(await download(input, url));
  check(data && Array.isArray(data.klines), 'no_data');
  check(data.code === symbol && data.market === venue, 'invalid_symbol');
  const local = nowStampInTimeZone('Asia/Shanghai', input.now);
  const today = local.slice(0, 10);
  const finished = local.slice(11, 16) >= '16:00';
  return (data.klines as string[]).flatMap((line) => {
    const [day, , close] = line.split(',');
    check(day && isIsoDate(day) && close);
    if (day > today || (day === today && !finished)) return [];
    return [quote(input, day, close)];
  });
}

async function eastmoney(input: ProviderInput): Promise<MarketQuote[]> {
  const { symbol, currency, exchange } = input.request;
  check(currency === 'CNY', 'currency');
  if (exchange === 'XSHG' || exchange === 'XSHE') return mainlandCloses(input);
  check(/^\d{6}$/.test(symbol) && ['', 'CN', 'EASTMONEY'].includes(exchange.toUpperCase()), 'invalid_symbol');
  const data = await download(input, new URL(`https://fund.eastmoney.com/pingzhongdata/${symbol}.js`));
  // Read only JSON literals from the fund history feed. Never run script or
  // use estimated NAV, accumulated NAV, or income per 10,000 units as a price.
  const code = /\bvar\s+fS_code\s*=\s*"(\d{6})"\s*;/.exec(data)?.[1];
  const name = /\bvar\s+fS_name\s*=\s*"([^"\r\n]+)"\s*;/.exec(data)?.[1];
  const trend = /\bvar\s+Data_netWorthTrend\s*=\s*(\[[^;]*\])\s*;/.exec(data)?.[1];
  check(code && name && trend, 'no_data');
  check(code === symbol, 'invalid_symbol');
  check(!/美元|美金|欧元|英镑|澳元|港币|港元|日元|加元|USD|EUR|HKD|JPY|GBP|AUD|CAD/i.test(name), 'currency');
  const rows = z.array(z.object({ x: z.number().int(), y: z.number().nullable() })).parse(JSON.parse(trend));
  const cutoff = Date.parse(input.request.date + 'T23:59:59.999+08:00');
  return rows.filter(({ x }) => x <= cutoff && x <= input.now.getTime()).slice(-5).flatMap(({ x, y }) => {
    const date = todayInTimeZone('Asia/Shanghai', new Date(x));
    return y !== null ? [quote(input, date, y, 'nav')] : [];
  });
}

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

async function yahoo(input: ProviderInput): Promise<MarketQuote[]> {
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

const twelveSchema = z.object({
  meta: z.object({
    symbol: z.string(), interval: z.literal('1day'), currency: z.string(),
    exchange_timezone: z.string(), exchange: z.string(), mic_code: z.string().optional(),
  }),
  values: z.array(z.object({ datetime: z.string(), close: z.string() })),
});

async function twelve(input: ProviderInput): Promise<MarketQuote[]> {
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

async function alpha(input: ProviderInput): Promise<MarketQuote[]> {
  const { symbol, exchange, currency } = input.request;
  check(input.apiKey, 'invalid_key');
  // TIME_SERIES_DAILY lacks a currency field. Only accept unqualified US
  // symbols on the USD market and verify the exchange time zone in the reply.
  check(currency === 'USD', 'currency');
  const mic = market(exchange);
  check(/^[a-z]{1,6}$/i.test(symbol) && (!mic || mic === 'US' || usExchanges.has(mic)), 'invalid_symbol');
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

const customSchema = z.object({
  symbol: z.string(), exchange: z.string(), currency: z.string(),
  date: z.string(), unitPrice: z.string(), kind: z.enum(['close', 'nav']),
});

async function custom(input: ProviderInput): Promise<MarketQuote[]> {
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

const adapters = { eastmoney, yahoo, twelve, alpha, custom };

export async function fetchMarketQuotes(input: ProviderInput): Promise<MarketQuote[]> {
  try {
    const { symbol, date } = input.request;
    check(isIsoDate(date));
    check(/^[A-Za-z0-9^][A-Za-z0-9._^/-]{0,31}$/.test(symbol), 'invalid_symbol');
    const rows = await adapters[input.provider](input);
    const byDate = new Map<string, MarketQuote>();
    for (const row of rows) {
      if (row.date > date) continue;
      const prior = byDate.get(row.date);
      check(!prior || (prior.unitPrice === row.unitPrice && prior.kind === row.kind));
      byDate.set(row.date, row);
    }
    check(byDate.size, 'no_data');
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-5);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('invalid_data');
  }
}
