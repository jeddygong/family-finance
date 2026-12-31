import { quoteToValuation, unitValueCents } from '@family-finance/shared';
import { describe, expect, it, vi } from 'vitest';
import { fetchGoldHistory, fetchMarketQuotes, providerLimits, quoteIdentity, sampleQuoteRequest, type ProviderInput } from '../src';

const now = new Date('2026-01-10T01:00:00.000Z');
const request = sampleQuoteRequest('xaus', 'CNY', '2026-01-10');
const asOf = '2026-01-10T00:59:57.000Z';
const spot = {
  xau: { price: 765.0424, currency: 'CNY', unit: 'gram' },
  spot_usd_oz: 3564.649902, per_gram_usd: 114.6062,
  price_as_of: asOf, data_state: { status: 'fresh', as_of: asOf },
  stale: false, fx_stale: false,
};

function run(patch: Record<string, unknown> = {}, options: Partial<ProviderInput> = {}) {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ ...spot, ...patch }));
  const quotes = fetchMarketQuotes({ provider: 'xaus', request, now, timezone: 'Asia/Shanghai', fetcher, ...options });
  return { quotes, fetcher };
}

it('uses one per-gram identity for all gold products and only requests the quoted currency and unit', async () => {
  expect(providerLimits('xaus')).toEqual({ limit: 500, perMinute: 4 });
  const identity = quoteIdentity('xaus', { type: 'gold', symbol: 'LOCAL-123', exchange: 'BANK' });
  expect(identity).toEqual({ symbol: 'XAU', exchange: 'GRAM' });
  expect(request).toEqual({ ...identity, currency: 'CNY', date: '2026-01-10' });
  const { quotes, fetcher } = run();
  const [gold] = await quotes;
  expect(gold).toEqual({ ...request, provider: 'xaus', kind: 'spot', unitPrice: '765.0424', asOf });
  expect(unitValueCents('12.5', gold!.unitPrice, 'CNY')).toBe(956303);
  expect(fetcher).toHaveBeenCalledOnce();
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe('https://xaus.com/api/v1/spot?currency=CNY&unit=gram&compact=1');
  expect(init).toMatchObject({ headers: {}, credentials: 'omit', redirect: 'error' });
  expect(quoteToValuation(request, { ...gold!, provider: 'custom' })).toBeNull();
  expect(quoteToValuation(request, { ...gold!, kind: 'close' })).toBeNull();
  expect(quoteToValuation(request, { ...gold!, asOf: undefined })).toBeNull();
});

it('uses the actual local observation date and needs no FX conversion for USD', async () => {
  const us = sampleQuoteRequest('xaus', 'USD', '2026-01-09');
  const data = { xau: { price: 114.6062, currency: 'USD', unit: 'gram' }, fx_stale: true };
  expect(await run(data, { request: us, timezone: 'America/New_York' }).quotes)
    .toEqual([{ ...us, provider: 'xaus', kind: 'spot', asOf, unitPrice: '114.6062' }]);
  const midnight = '2026-01-09T23:59:58.000Z';
  const result = run({ price_as_of: midnight, data_state: { status: 'fresh', as_of: midnight } },
    { now: new Date('2026-01-10T00:00:01Z'), timezone: 'UTC' });
  expect((await result.quotes)[0]?.date).toBe('2026-01-09');
});

it.each([
  [{ xau: { ...spot.xau, unit: 'troy_oz' } }, 'invalid_data'],
  [{ xau: { ...spot.xau, currency: 'USD' } }, 'currency'],
  [{ xau: { ...spot.xau, price: 0 } }, 'invalid_data'],
  [{ xau: undefined }, 'invalid_data'],
  [{ stale: true }, 'stale'],
  [{ fx_stale: true }, 'stale'],
  [{ fx_stale: undefined }, 'stale'],
  [{ data_state: { ...spot.data_state, status: 'stale' } }, 'stale'],
  [{ price_as_of: now.toISOString() }, 'invalid_data'],
] as const)('rejects wrong or stale gold fields %j', async (data, code) => {
  await expect(run(data).quotes).rejects.toMatchObject({ code });
});

it('rejects old and future observations even with fresh flags', async () => {
  for (const timestamp of ['2026-01-09T03:00:00Z', '2026-01-10T01:20:00Z']) {
    const data = { price_as_of: timestamp, data_state: { status: 'fresh', as_of: timestamp } };
    await expect(run(data).quotes).rejects.toMatchObject({ code: 'stale' });
  }
  const wrong = run({}, { request: { ...request, symbol: 'XAG' } });
  await expect(wrong.quotes).rejects.toMatchObject({ code: 'invalid_symbol' });
  expect(wrong.fetcher).not.toHaveBeenCalled();
});

describe('confirmed gold history', () => {
  const body = {
    symbol: 'XAUUSD', currency: 'USD', interval: 'daily', unit: 'troy_oz',
    first_party_from: '2026-01-08', updated_at: asOf,
    data_state: { status: 'fresh', source: 'archive' },
    points: [
      { d: '2026-01-07', c: 3333 }, // pre-archive futures
      { d: '2026-01-09', c: 3110.34768 },
      { d: '2026-01-08', c: 3172.5546336 },
      { d: '2026-01-10', c: 3200 }, // incomplete session
    ],
  };
  const rates = vi.fn(async () => (date: string) => date === '2026-01-09' ? '7.1' : '7.0');
  function history(data = body, currency: 'USD' | 'CNY' = 'CNY', load: () => Promise<(date: string) => string | undefined> = rates) {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(data));
    const rows = fetchGoldHistory({ provider: 'xaus', request: { ...request, currency }, now, fetcher }, load);
    return { rows, fetcher };
  }

  it('uses dated rates and troy ounces, omitting futures and unfinished sessions', async () => {
    const { rows, fetcher } = history();
    expect(await rows).toEqual([
      { ...request, provider: 'xaus', kind: 'close', date: '2026-01-08', unitPrice: '714' },
      { ...request, provider: 'xaus', kind: 'close', date: '2026-01-09', unitPrice: '710' },
    ]);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('https://xaus.com/api/v1/history?days=30&compact=1');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error', headers: {} });
    const beforeClose = history({ ...body, updated_at: '2026-01-09T21:59:59Z' });
    expect((await beforeClose.rows).map(row => row.date)).toEqual(['2026-01-08']);
  });

  it('requires no FX for USD and skips unavailable FX instead of borrowing a later rate', async () => {
    const noRates = vi.fn(async () => () => undefined);
    expect((await history(body, 'USD', noRates).rows).map(q => q.unitPrice)).toEqual(['102', '100']);
    expect(noRates).not.toHaveBeenCalled();
    expect(await history(body, 'CNY', noRates).rows).toEqual([]);
  });

  it('rejects ambiguous, stale and mismatched archive responses', async () => {
    for (const patch of [
      { currency: 'CNY' }, { unit: 'gram' }, { symbol: 'XAGUSD' }, { first_party_from: '' },
      { updated_at: '2026-01-08T22:00:00Z' }, { data_state: { status: 'stale', source: 'archive' } },
      { points: [...body.points, { d: '2026-01-09', c: 1 }] },
    ]) await expect(history({ ...body, ...patch }).rows).rejects.toMatchObject({ code: expect.any(String) });
  });
});
