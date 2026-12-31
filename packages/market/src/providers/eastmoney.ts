import {
  countChars, isIsoDate, MAX_HOLDING_NAME_LENGTH, nowStampInTimeZone, todayInTimeZone,
} from '@family-finance/shared';
import { z } from 'zod';
import { download } from '../http';
import { check, quote, type ProviderInput, type QuoteObservation } from '../provider';

async function mainlandCloses(input: ProviderInput, limit: number) {
  const { exchange, symbol, date } = input.request;
  const shanghai = exchange === 'XSHG';
  const venue = shanghai ? 1 : 0;
  check((shanghai ? /^(?:60|68|51|56|58)\d{4}$/ : /^(?:00|30|15)\d{4}$/).test(symbol), 'invalid_symbol');
  const url = new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get');
  url.search = new URLSearchParams({
    // The final bar can still be trading, so request one spare observation.
    secid: venue + '.' + symbol, klt: '101', fqt: '0', lmt: String(limit + 1), end: date.replaceAll('-', ''),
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

export async function eastmoney(input: ProviderInput, limit: number): Promise<QuoteObservation[]> {
  const { symbol, currency, exchange } = input.request;
  check(currency === 'CNY', 'currency');
  if (exchange === 'XSHG' || exchange === 'XSHE') return mainlandCloses(input, limit);
  check(/^\d{6}$/.test(symbol) && ['', 'CN', 'EASTMONEY'].includes(exchange.toUpperCase()), 'invalid_symbol');
  const data = await download(input, new URL(`https://fund.eastmoney.com/pingzhongdata/${symbol}.js`));
  // Read only JSON literals from the fund history feed. Never run script or
  // use estimated NAV, accumulated NAV, or income per 10,000 units as a price.
  const code = /\bvar\s+fS_code\s*=\s*"(\d{6})"\s*;/.exec(data)?.[1];
  const name = /\bvar\s+fS_name\s*=\s*"([^"\r\n]+)"\s*;/.exec(data)?.[1];
  const trend = /\bvar\s+Data_netWorthTrend\s*=\s*(\[[^;]*\])\s*;/.exec(data)?.[1];
  check(code && name && trend, 'no_data');
  check(code === symbol, 'invalid_symbol');
  const fundName = name.trim();
  check(fundName && countChars(fundName) <= MAX_HOLDING_NAME_LENGTH && !/[\u0000-\u001f<>]/.test(fundName));
  check(!/美元|美金|欧元|英镑|澳元|港币|港元|日元|加元|USD|EUR|HKD|JPY|GBP|AUD|CAD/i.test(name), 'currency');
  const rows = z.array(z.object({ x: z.number().int(), y: z.number().nullable() })).parse(JSON.parse(trend));
  const cutoff = Math.min(Date.parse(input.request.date + 'T23:59:59.999+08:00'), input.now.getTime());
  return rows.filter(({ x }) => x <= cutoff).sort((a, b) => a.x - b.x).slice(-limit)
    .map(({ x, y }) => {
      const date = todayInTimeZone('Asia/Shanghai', new Date(x));
      return y === null ? { date, kind: 'missing' } : { ...quote(input, date, y, 'nav'), fundName };
    });
}
