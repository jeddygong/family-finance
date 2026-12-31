import type { QuoteRequest } from '@family-finance/shared';
import { describe, expect, it, vi } from 'vitest';
import { fetchMarketQuotes, fundPreview, providerLimits, ProviderError, quoteIdentity, sampleQuoteRequest } from '../src';

type Input = Parameters<typeof fetchMarketQuotes>[0];
const request: QuoteRequest = { symbol: 'IBM', currency: 'USD', exchange: 'XNYS', date: '2026-01-09' };
const now = new Date('2026-01-09T22:30:00Z');
const duringSession = new Date('2026-01-09T19:30:00Z');
const apiKey = 'test-key-never-return';
const customUrl = 'https://custom.example/fund';

function run(provider: Input['provider'], body: unknown, options: Partial<Input> = {}) {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body)));
  const quotes = fetchMarketQuotes({ provider, now, request, apiKey, customUrl, fetcher, ...options });
  return { quotes, fetcher };
}

describe('market providers', () => {
  it.each([
    ['eastmoney', '000001', 'CNY', 500, 10],
    ['yahoo', 'IBM', 'USD', 200, 10],
    ['twelve', 'AAPL', 'USD', 800, 8],
    ['alpha', 'IBM', 'USD', 25, 5],
    ['custom', 'IBM', 'EUR', 800, 20],
  ] as const)('uses the existing probe and local limits for %s', (provider, symbol, currency, limit, perMinute) => {
    expect(sampleQuoteRequest(provider, 'EUR', request.date)).toEqual({ symbol, currency, date: request.date, exchange: '' });
    expect(providerLimits(provider)).toEqual({ limit, perMinute });
  });

  it('maps mainland listed instruments without changing OTC or custom identifiers', () => {
    const code = { symbol: '000001', exchange: 'CN' };
    expect(quoteIdentity('eastmoney', { ...code, type: 'stock' })).toEqual({ ...code, exchange: 'XSHE' });
    expect(quoteIdentity('eastmoney', { ...code, type: 'fund' })).toEqual(code);
    expect(quoteIdentity('custom', { ...code, type: 'stock' })).toEqual(code);
  });

  it('only previews the newest observation when it is a named fund NAV', () => {
    const nav = { ...request, kind: 'nav', provider: 'eastmoney', fundName: 'Test Fund', unitPrice: '1.1' } as const;
    expect(fundPreview([nav])).toEqual({
      ok: true, symbol: request.symbol, name: nav.fundName, date: request.date, unitPrice: nav.unitPrice,
    });
    expect(fundPreview([nav, { ...nav, kind: 'estimate' }])).toEqual({ ok: false, error: 'no_data' });
    expect(fundPreview([{ ...nav, fundName: undefined }])).toEqual({ ok: false, error: 'no_data' });
  });

  const eastRequest: QuoteRequest = { ...request, symbol: '000001', exchange: 'CN', currency: 'CNY' };
  const navFeed = `
    var fS_code="000001";
    var fS_name = "示例基金";
    var Data_netWorthTrend = [{"x":${Date.parse('2026-01-08T16:00Z')},"y":1.0123}];
    var Data_ACWorthTrend = [[0,3.9888]];
    throw Error('never execute this feed');
  `;
  it('reads only confirmed Eastmoney NAVs using the Shanghai calendar and the actual fund code', async () => {
    const { quotes, fetcher } = run('eastmoney', navFeed, { request: eastRequest });
    expect(await quotes).toEqual([{ ...eastRequest, provider: 'eastmoney', fundName: '示例基金', unitPrice: '1.0123', kind: 'nav' }]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0]![0])).toBe('https://fund.eastmoney.com/pingzhongdata/000001.js');
    await expect(run('eastmoney', navFeed.replace('000001', '000002'), { request: eastRequest }).quotes)
      .rejects.toMatchObject({ code: 'invalid_symbol' });
    await expect(run('eastmoney', navFeed.replace('示例基金', '示例基金(美元)'), { request: eastRequest }).quotes)
      .rejects.toMatchObject({ code: 'currency' });
    await expect(run('eastmoney', 'jsonpgz({"gsz":"9.99"})', { request: eastRequest }).quotes)
      .rejects.toMatchObject({ code: 'no_data' });
  });

  it('backfills the latest thirty published NAVs in one request even if the history is reversed', async () => {
    const rows = Array.from({ length: 36 }, (_, i) => ({
      x: Date.parse('2026-01-09T00:00+08:00') + (1 - i) * 86_400_000, y: 1 + i / 100,
    }));
    const body = navFeed.replace(/Data_netWorthTrend = .*?;/, 'Data_netWorthTrend = ' + JSON.stringify(rows) + ';');
    const { quotes, fetcher } = run('eastmoney', body, { request: eastRequest });
    const result = await quotes;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(result).toHaveLength(30);
    expect(result[0]).toMatchObject({ date: '2025-12-11', unitPrice: '1.3' });
    expect(result[0]).not.toHaveProperty('previousQuoteDate');
    expect(result.at(-1)).toMatchObject({ date: '2026-01-09', previousQuoteDate: '2026-01-08', unitPrice: '1.01' });
  });

  it('links consecutive publication dates across a weekend without bridging a missing NAV or a long interruption', async () => {
    const rows = ['2025-12-10', '2026-01-02', '2026-01-05', '2026-01-06', '2026-01-08', '2026-01-08']
      .map(day => ({ x: Date.parse(day + 'T00:00+08:00'), y: day === '2026-01-06' ? null : 1.01 }));
    const body = navFeed.replace(/Data_netWorthTrend = .*?;/, 'Data_netWorthTrend = ' + JSON.stringify(rows) + ';');
    const { quotes } = run('eastmoney', body, { request: eastRequest });
    expect((await quotes).map(q => [q.date, q.previousQuoteDate])).toEqual([
      ['2025-12-10', undefined], ['2026-01-02', null],
      ['2026-01-05', '2026-01-02'], ['2026-01-08', null],
    ]);
  });

  it('checks the mainland venue, requests unadjusted daily prices and excludes intraday bars', async () => {
    const request = { ...eastRequest, exchange: 'XSHG', symbol: '510300' };
    const data = { market: 1, code: request.symbol, klines: ['2026-01-08,4.000,4.015', '2026-01-09,4.011,4.039'] };
    const early = run('eastmoney', { data }, { request, now: new Date('2026-01-09T06:25:00Z') });
    expect(await early.quotes).toEqual([{ ...request, date: '2026-01-08', provider: 'eastmoney', kind: 'close', unitPrice: '4.015' }]);
    const url = new URL(String(early.fetcher.mock.calls[0]![0]));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ secid: '1.510300', fqt: '0', klt: '101', lmt: '31' });
    expect((await run('eastmoney', { data }, { request }).quotes).at(-1)).toMatchObject({
      unitPrice: '4.039', previousQuoteDate: '2026-01-08',
    });
    await expect(run('eastmoney', { data: { ...data, market: 0 } }, { request }).quotes)
      .rejects.toMatchObject({ code: 'invalid_symbol' });
  });

  it('keeps the five-bar stock window and does not mark stock closes as consecutive ETF quotes', async () => {
    const request = { ...eastRequest, exchange: 'XSHE' };
    const klines = Array.from({ length: 8 }, (_, i) => '2026-01-0' + (i + 1) + ',4.011,4.039');
    const { quotes } = run('eastmoney', { data: { market: 0, code: request.symbol, klines } }, { request });
    const result = await quotes;
    expect(result).toHaveLength(5);
    expect(result.every(q => !q.previousQuoteDate)).toBe(true);
  });

  const regularEnd = Date.parse('2026-01-09T21:00Z') / 1000;
  const yahoo = {
    chart: { result: [{
      meta: { symbol: 'IBM', currency: 'USD', exchangeTimezoneName: 'America/New_York',
        exchangeName: 'NYQ', dataGranularity: '1d', priceHint: 2, regularMarketTime: regularEnd,
        currentTradingPeriod: { regular: { end: regularEnd } } },
      timestamp: [regularEnd - 86400, regularEnd],
      indicators: { quote: [{ close: [125, 126.11000061035156] }], adjclose: [{ adjclose: [80, 81] }] },
    }] },
  };
  it('verifies Yahoo exchange aliases, uses the raw daily close and excludes unfinished bars', async () => {
    const { quotes, fetcher } = run('yahoo', yahoo);
    expect(await quotes).toEqual([
      { ...request, provider: 'yahoo', unitPrice: '125', kind: 'close', date: '2026-01-08' },
      { ...request, provider: 'yahoo', unitPrice: '126.11', kind: 'close' },
    ]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toContain('/v8/finance/chart/IBM?');
    expect(String(url)).not.toContain(apiKey);
    expect(init?.headers).toEqual({});
    expect(await run('yahoo', yahoo, { now: duringSession }).quotes).toHaveLength(1);
    await expect(run('yahoo', yahoo, { request: { ...request, exchange: 'XNAS' } }).quotes)
      .rejects.toMatchObject({ code: 'invalid_symbol' });
    const pence = structuredClone(yahoo);
    pence.chart.result[0]!.meta.currency = 'GBp';
    await expect(run('yahoo', pence, { request: { ...request, currency: 'GBP' } }).quotes)
      .rejects.toMatchObject({ code: 'currency' });
  });

  const twelve = {
    meta: { symbol: 'IBM', interval: '1day', currency: 'USD',
      exchange_timezone: 'America/New_York', exchange: 'NYSE', mic_code: 'XNYS' },
    values: Array.from({ length: 8 }, (_, i) => ({ datetime: '2026-01-0' + (9 - i), close: '241.1123' })),
    status: 'ok',
  };
  it('sends Twelve Data credentials only as an authorization header, returns at most five sorted closes', async () => {
    const { quotes, fetcher } = run('twelve', twelve, { now: duringSession });
    expect((await quotes).map((q) => q.date)).toEqual([
      '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08',
    ]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).not.toContain(apiKey);
    expect(Object.fromEntries(new URL(String(url)).searchParams)).toMatchObject({
      interval: '1day', mic_code: 'XNYS', symbol: 'IBM', adjust: 'none',
    });
    expect(init?.headers).toEqual({ Authorization: 'apikey ' + apiKey });
    expect((await run('twelve', twelve).quotes).at(-1)).toMatchObject({ date: request.date, unitPrice: '241.1123' });
    await expect(run('twelve', { status: 'error', code: 429, message: apiKey }).quotes)
      .rejects.toMatchObject({ code: 'quota', message: 'quota' });
    await expect(run('twelve', twelve, { request: { ...request, currency: 'CAD' } }).quotes)
      .rejects.toMatchObject({ code: 'currency' });
  });

  const alpha = {
    'Meta Data': { '2. Symbol': 'IBM', '5. Time Zone': 'US/Eastern' },
    'Time Series (Daily)': {
      '2026-01-08': { '4. close': '93.0000' },
      '2026-01-09': { '4. close': '99.2500' },
    },
  };
  it('limits Alpha Vantage daily to USD and US tickers, honors the report date and avoids adjusted closes', async () => {
    const { quotes, fetcher } = run('alpha', alpha);
    expect((await quotes).at(-1)).toEqual({ ...request, unitPrice: '99.2500', kind: 'close', provider: 'alpha' });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get('function')).toBe('TIME_SERIES_DAILY');
    expect((await run('alpha', alpha, { now: duringSession }).quotes).at(-1)?.date).toBe('2026-01-08');
    expect(await run('alpha', alpha, { request: { ...request, date: '2026-01-08' } }).quotes).toHaveLength(1);
    await expect(run('alpha', { Information: 'API limit reached for ' + apiKey }).quotes)
      .rejects.toMatchObject({ code: 'quota', message: 'quota' });
    const other = structuredClone(alpha);
    other['Meta Data']['5. Time Zone'] = 'America/Toronto';
    await expect(run('alpha', other).quotes).rejects.toMatchObject({ code: 'currency' });
    const foreign = run('alpha', alpha, { request: { ...request, symbol: 'IBM.LON' } });
    await expect(foreign.quotes).rejects.toMatchObject({ code: 'invalid_symbol' });
    expect(foreign.fetcher).not.toHaveBeenCalled();
  });

  const custom = { ...request, kind: 'nav', unitPrice: '1.00000001' };
  it('does not mistake a requested ticker in a valid quote for a verification challenge', async () => {
    const symbol = 'CAPTCHA';
    const { quotes } = run('custom', { ...custom, symbol }, { request: { ...request, symbol } });
    expect((await quotes)[0]?.symbol).toBe(symbol);
  });

  it('permits a ten-day lag and rejects a latest quote older than that cutoff', async () => {
    const older = { ...custom, date: '2025-12-29' };
    const cutoff = { ...custom, date: '2025-12-30' };
    await expect(run('custom', [cutoff, older]).quotes).resolves.toHaveLength(2);
    await expect(run('custom', older).quotes).rejects.toMatchObject({ code: 'stale' });
  });

  it('confines requests and response fields to the custom contract, deduplicates identical marks', async () => {
    const { quotes, fetcher } = run('custom', [custom, { ...custom, secret: apiKey }]);
    expect(await quotes).toEqual([{ ...custom, provider: 'custom' }]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual(request);
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', headers: { Authorization: 'Bearer ' + apiKey } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const unsafe = run('custom', custom, { customUrl: 'http://custom.example' });
    await expect(unsafe.quotes).rejects.toMatchObject({ code: 'unavailable' });
    expect(unsafe.fetcher).not.toHaveBeenCalled();
    await expect(run('custom', [custom, { ...custom, unitPrice: '1.7' }]).quotes)
      .rejects.toMatchObject({ code: 'invalid_data' });
  });

  it.each([
    [{ kind: 'estimate' }, 'invalid_data'], [{ unitPrice: '-1' }, 'invalid_data'],
    [{ unitPrice: '0' }, 'invalid_data'], [{ unitPrice: '1.000000001' }, 'invalid_data'],
    [{ unitPrice: '1e2' }, 'invalid_data'], [{ date: '2026-01-10' }, 'no_data'],
    [{ date: '2025-02-29' }, 'invalid_data'], [{ exchange: 'NYSE' }, 'invalid_symbol'],
    [{ symbol: 'OTHER' }, 'invalid_symbol'], [{ currency: 'CAD' }, 'currency'],
  ] as const)('rejects malformed, future and mismatched custom quotes %o', async (patch, code) => {
    await expect(run('custom', { ...custom, ...patch }).quotes).rejects.toMatchObject({ code });
  });

  it('bounds response size and never echoes the remote error, API key, or response body', async () => {
    await expect(run('custom', ' '.repeat(524289) + JSON.stringify(custom)).quotes)
      .rejects.toMatchObject({ code: 'invalid_data' });
    await expect(run('alpha', null, { fetcher: async () => { throw new Error(apiKey); } }).quotes)
      .rejects.toEqual(new ProviderError('unavailable'));
    await expect(run('alpha', null, { fetcher: async () => new Response(apiKey, { status: 401 }) }).quotes)
      .rejects.toMatchObject({ code: 'invalid_key', message: 'invalid_key' });
    await expect(run('yahoo', null, { fetcher: async () => new Response('Denied', { status: 403 }) }).quotes)
      .rejects.toMatchObject({ code: 'restricted' });
    await expect(run('custom', '<html>Verify you are human ' + apiKey).quotes)
      .rejects.toMatchObject({ code: 'restricted', message: 'restricted' });
    await expect(run('custom', '<html>' + apiKey).quotes)
      .rejects.toMatchObject({ code: 'invalid_data', message: 'invalid_data' });
  });
});
