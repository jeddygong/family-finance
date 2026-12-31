import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fetchMarketQuotes, previewChinaWealth, ProviderError } from '@family-finance/market';
import { createTestApp } from './helpers/create-test-app';
import { createSessionClient, setupLedger } from './helpers/api-client';

// The adapter has its own transport and response fixtures. Exercise the server's
// actual routing, quotas, caching, pricing, access checks and SQLite writes.
vi.mock('@family-finance/market', async (importOriginal) => ({
  ...await importOriginal<typeof import('@family-finance/market')>(),
  fetchMarketQuotes: vi.fn(),
  previewChinaWealth: vi.fn(),
}));

const preview = '/api/market/chinawealth-preview';
const settings = '/api/market/settings';
const probe = '/api/market/test';
const sync = '/api/market/sync';
const holdings = '/api/holdings';
const prodRegCode = 'Z7001626000529';
const share = { prodRegCode, subShareCode: '133064A' };
const product = { ok: true as const, prodRegCode, name: 'Fixture', subShareCodes: ['133064AM', '133064A'] };
const config = { version: 0, globalProvider: 'off', chinaEnabled: false, autoSync: true };
const key = 'fixture-only';
const apps: FastifyInstance[] = [];

async function fixture(currency: 'CNY' | 'USD' = 'CNY', fx?: typeof fetch) {
  const app = await createTestApp({
    now: () => new Date('2026-05-08T12:30:00.000Z'),
    env: { MARKET_CHINAWEALTH_SIGN_KEY: key, MARKET_CMB_AUTH_SN: '' },
    marketFetch: fx ?? (async () => { throw new Error('No external requests in tests'); }),
  });
  apps.push(app);
  const { admin, member, adminAccountId, institutions } = await setupLedger(app, { currency, institutionPreset: 'CN' });
  const save = (patch: object) => admin.request({ method: 'PUT', url: settings, payload: { ...config, ...patch } });
  const draft = {
    institutionId: institutions[0]!.id, firstBoughtOn: '2026-05-06', name: 'My private holding',
    type: 'bank_wealth', symbol: share.subShareCode, chinaWealthRegCode: prodRegCode, initialQuantity: '100',
    funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '100', note: 'Private note',
  };
  const add = async (patch: object = {}) => {
    const response = await admin.post(holdings, { ...draft, ...patch });
    expect(response.statusCode).toBe(201);
    return response.json().holding.id as string;
  };
  const detail = async (id: string) => (await admin.get(holdings + '/' + id)).json();
  return { app, admin, member, save, draft, add, detail };
}

beforeEach(() => {
  vi.mocked(previewChinaWealth).mockResolvedValue(product);
  vi.mocked(fetchMarketQuotes).mockImplementation(async ({ provider, request }) => [{
    ...request, provider, kind: 'nav', fundName: product.name,
    unitPrice: request.exchange === share.subShareCode ? '1.011' : '1.055',
  }]);
});

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
  vi.resetAllMocks();
});

describe('ChinaWealth registration and share classes', () => {
  it('discovers shares on demand and only prices the selected share in the requested currency', async () => {
    const { admin, app, save } = await fixture();
    const path = '/api/market/china-lookup';
    await save({ chinaWealthEnabled: true });
    const input = { provider: 'chinawealth', prodRegCode, currency: 'USD' };
    expect((await admin.post(path, input)).json()).toEqual({ ...product, kind: 'shares' });
    expect(previewChinaWealth).toHaveBeenCalledTimes(1);
    expect(fetchMarketQuotes).not.toHaveBeenCalled();
    const result = await admin.post(path, { ...input, subShareCode: share.subShareCode });
    expect(result.json()).toEqual({
      ok: true, kind: 'quote', name: product.name, currency: 'USD', symbol: share.subShareCode,
      date: '2026-05-08', unitPrice: '1.011',
    });
    expect(result.body).not.toContain(key);
    expect(fetchMarketQuotes).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'chinawealth', request: { symbol: prodRegCode, exchange: share.subShareCode, currency: 'USD', date: '2026-05-08' },
    }));
    expect(app.dbClient.sqlite.prepare('SELECT * FROM market_cache').all()).toHaveLength(0);
    expect((await admin.get(settings)).json().quotas.chinawealth.used).toBe(2);
  });

  it('upgrades an unchanged legacy NAV with verified disclosure dates and clears them on manual edit', async () => {
    const { admin, add, save, detail } = await fixture();
    await save({ chinaWealthEnabled: true });
    const holdingId = await add({ firstBoughtOn: '2026-05-01' });
    let adjacent = false;
    vi.mocked(fetchMarketQuotes).mockImplementation(async ({ provider, request }) => [
      { ...request, provider, kind: 'nav', date: '2026-05-05', unitPrice: '1' },
      { ...request, provider, kind: 'nav', date: '2026-05-08', unitPrice: '1.02',
        ...(adjacent ? { previousQuoteDate: '2026-05-05' } : {}) },
    ]);
    await admin.post(sync, { holdingId });
    const before = await detail(holdingId);
    expect(before.summary.latestGain.kind).toBe('interval');
    adjacent = true;
    await save({ version: 1, autoSync: false });
    await admin.post(sync, { holdingId });
    const after = await detail(holdingId);
    expect(after.summary).toMatchObject({ dailyGainCents: 200, latestGain: { kind: 'daily', basis: 'disclosure' } });
    const mark = after.events[0];
    expect(mark).toMatchObject({ id: before.events[0].id, previousQuoteDate: '2026-05-05' });
    expect(after.events).toHaveLength(before.events.length);
    await admin.patch(holdings + '/' + holdingId + '/events/' + mark.id, { version: mark.version, amount: '103' });
    await admin.post(sync, { holdingId });
    const manual = await detail(holdingId);
    expect(manual.events[0]).toMatchObject({ provider: null, previousQuoteDate: null, amountCents: 10300 });
    expect(manual.summary).toMatchObject({ dailyGainCents: null, latestGain: { kind: 'interval', gainCents: 300 } });
  });

  it('requires a separate admin setting, keeps the signing key server-side and respects older client saves', async () => {
    const { app, admin, member, save } = await fixture();
    const guest = createSessionClient(app);
    expect((await guest.post(preview, share)).statusCode).toBe(401);
    expect((await member.post(preview, share)).json()).toEqual({ ok: false, error: 'disabled' });
    expect((await admin.post(probe, { provider: 'chinawealth' })).statusCode).toBe(400);
    expect((await save({ globalProvider: 'chinawealth' })).statusCode).toBe(400);
    const input = { ...config, chinaWealthEnabled: true };
    expect((await member.request({ method: 'PUT', url: settings, payload: input })).statusCode).toBe(403);
    expect((await save(input)).json()).toMatchObject({ chinaWealthEnabled: true, chinaWealthAvailable: true });
    const saved = await save({ version: 1, autoSync: false });
    expect(saved.json()).toMatchObject({ chinaWealthEnabled: true, autoSync: false });
    expect(saved.body).not.toContain(key);
    expect((await member.get('/api/market/capabilities')).json()).toEqual({
      chinaEnabled: false, chinaWealthEnabled: true, bankEnabled: false, cmbAvailable: false,
      goldEnabled: false, globalProvider: 'off', autoSync: false,
    });
    expect((await admin.post(probe, { provider: 'chinawealth', apiKey: 'not-allowed' })).statusCode).toBe(400);
    expect(fetchMarketQuotes).not.toHaveBeenCalled();
    expect((await admin.post(probe, { provider: 'chinawealth' })).json()).toMatchObject({
      ok: true, symbol: prodRegCode, subShareCode: share.subShareCode,
    });
    expect(fetchMarketQuotes).toHaveBeenCalledWith(expect.objectContaining({ chinaWealthSignKey: key }));
    expect(app.dbClient.sqlite.prepare('SELECT credentials FROM market_settings').get()).toEqual({ credentials: '{}' });
  });

  it('keeps legacy codes manual, separates class caches and schedules only opted-in bank links', async () => {
    const { app, admin, member, save, add, detail } = await fixture();
    const id = await add({ exchange: 'Legacy-X' });
    const other = await add({ symbol: '133064AM' });
    const legacy = await add({ chinaWealthRegCode: undefined });
    const missing = await add({ initialQuantity: undefined });
    expect((await detail(id)).holding.market.mode).toBe('off');
    await save({ chinaWealthEnabled: true });
    expect((await detail(legacy)).holding.market.mode).toBe('manual');
    expect((await detail(missing)).holding.market.mode).toBe('missing_units');
    for (const invalid of [{ prodRegCode: '133064A' }, { ...share, subShareCode: '' }, { ...share, note: 'local' }]) {
      expect((await member.post(preview, invalid)).statusCode).toBe(400);
    }
    const response = await member.post(preview, { prodRegCode });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual(product);
    expect((await admin.post(preview, { prodRegCode })).json()).toEqual(product);
    expect(previewChinaWealth).toHaveBeenCalledTimes(1);
    expect(fetchMarketQuotes).not.toHaveBeenCalled();
    expect((await admin.post(preview, share)).json()).toEqual({
      ok: true, name: product.name, symbol: share.subShareCode, date: '2026-05-08', unitPrice: '1.011',
    });
    await app.market.runScheduled();
    expect((await detail(id)).summary.currentMarketCents).toBe(10110);
    expect((await detail(other)).summary.currentMarketCents).toBe(10550);
    expect((await detail(id)).events[0]).toMatchObject({ provider: 'chinawealth', unitPrice: '1.011' });
    const result = await admin.post(sync, {});
    expect(result.json().items).toHaveLength(2);
    expect(result.json().items).toContainEqual(expect.objectContaining({ holdingId: id, cached: true, status: 'unchanged' }));
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchMarketQuotes).mock.calls[0]![0].request).toEqual({
      symbol: prodRegCode, exchange: '133064A', date: '2026-05-08', currency: 'CNY',
    });
    expect((await admin.get(settings)).json().quotas.chinawealth.used).toBe(3);
    await save({ version: 1, chinaWealthEnabled: false });
    expect((await member.post(preview, { prodRegCode })).json()).toEqual({ ok: false, error: 'disabled' });
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    expect((await detail(id)).summary.currentMarketCents).toBe(10110);
  });

  it('previews USD products in a CNY ledger without sharing details or NAVs with CNY requests', async () => {
    const { admin, save } = await fixture();
    await save({ chinaWealthEnabled: true });
    expect((await admin.post(preview, { ...share, currency: 'EUR' })).statusCode).toBe(400);
    vi.mocked(previewChinaWealth).mockImplementation(async ({ request }) => ({ ...product, name: request.currency }));
    vi.mocked(fetchMarketQuotes).mockImplementation(async ({ provider, request }) => [{
      ...request, provider, kind: 'nav', unitPrice: request.currency === 'USD' ? '1.021' : '1.011',
    }]);
    for (const [params, currency, unitPrice] of [
      [{}, 'CNY', '1.011'], [{ currency: 'USD' }, 'USD', '1.021'], [{ currency: 'CNY' }, 'CNY', '1.011'],
    ] as const) {
      expect((await admin.post(preview, { prodRegCode, ...params })).json()).toMatchObject({ ok: true, name: currency });
      expect((await admin.post(preview, { ...share, ...params })).json()).toMatchObject({ ok: true, unitPrice });
    }
    expect(previewChinaWealth).toHaveBeenCalledTimes(2);
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(2);
  });

  it('uses the NAV date for USD conversion and keeps separate CNY and USD marks for the same codes', async () => {
    const fx = vi.fn<typeof fetch>(async () => new Response(`<Cube>
      <Cube time="2026-05-08"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.2"/></Cube>
      <Cube time="2026-05-07"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.1"/></Cube>
    </Cube>`));
    const { app, admin, add, save, detail } = await fixture('CNY', fx);
    await save({ chinaWealthEnabled: true });
    const usd = { type: 'usd_wealth', initialAmountCurrency: 'CNY', initialAmount: '700', salesCode: 'BANK1' };
    const first = await add(usd);
    const initial = await add({ ...usd, initialUnitPrice: '1.30', initialValuationOn: '2026-05-07', valuationUsdCnyRate: '7' });
    const local = await add();
    const manual = await add({ ...usd, chinaWealthRegCode: '' });
    vi.mocked(fetchMarketQuotes).mockImplementation(async ({ provider, request }) =>
      ['2026-05-07', '2026-05-08'].map(date => ({
        ...request, date, provider, kind: 'nav', unitPrice: request.currency === 'USD' ? '1.10' : '1.05',
      })));
    expect((await admin.post(preview, { ...share, currency: 'USD' })).json())
      .toMatchObject({ unitPrice: '1.10', usdCnyRate: '7.200000', date: '2026-05-08' });
    await app.market.runScheduled();
    expect(fx).toHaveBeenCalledTimes(1);
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(2);
    expect((await detail(local)).summary.currentMarketCents).toBe(10500);
    expect((await detail(manual)).holding.market.mode).toBe('manual');
    const updated = await detail(first);
    expect(updated.holding).toMatchObject({ salesCode: 'BANK1', currency: 'USD', market: { provider: 'chinawealth', mode: 'ready' } });
    expect(updated.events[1]).toMatchObject({ occurredOn: '2026-05-07', usdCnyRate: '7.100000', amountCents: 78100, usdAmountCents: 11000 });
    expect(updated.events[0]).toMatchObject({ occurredOn: '2026-05-08', usdCnyRate: '7.200000', amountCents: 79200, usdAmountCents: 11000 });
    expect(updated.summary).toMatchObject({ currentMarketCents: 79200, dailyGainCents: 1100, cumulativeGainCents: 9200 });
    expect((await detail(initial)).events[1]).toMatchObject({ occurredOn: '2026-05-07', usdCnyRate: '7', amountCents: 91000 });
    // Provider corrections must refresh both currencies without moving cash or changing the saved rate.
    await save({ version: 1, autoSync: false });
    vi.mocked(fetchMarketQuotes).mockImplementationOnce(async ({ provider, request }) =>
      [{ ...request, provider, kind: 'nav', unitPrice: '1.15' }]);
    expect((await admin.post(sync, { holdingId: first })).json().items[0].status).toBe('updated');
    const corrected = await detail(first);
    expect(corrected.events).toHaveLength(3);
    expect(corrected.events[0]).toMatchObject({ amountCents: 82800, usdAmountCents: 11500, usdCnyRate: '7.200000' });
  });

  it('preserves the last valuation when the USD reference rate is unavailable', async () => {
    const { admin, add, save, detail } = await fixture();
    await save({ chinaWealthEnabled: true });
    const holdingId = await add({ type: 'usd_wealth', usdCnyRate: '7.1' });
    const result = await admin.post(sync, { holdingId });
    expect(result.json().items[0]).toMatchObject({ status: 'failed', error: 'fx_unavailable' });
    const preserved = await detail(holdingId);
    expect(preserved.summary.currentMarketCents).toBe(71000);
    expect(preserved.events).toHaveLength(1);
  });

  it('keeps a CNY automatic valuation in its original currency when the holding switches to USD', async () => {
    const { admin, add, detail, save } = await fixture('CNY', async () => new Response(
      '<Cube time="2026-05-08"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.2"/></Cube>',
    ));
    await save({ chinaWealthEnabled: true });
    const holdingId = await add();
    await admin.post(sync, { holdingId });
    const before = await detail(holdingId);
    expect(before.summary.currentMarketCents).toBe(10110);
    const changed = await admin.patch(holdings + '/' + holdingId, {
      version: before.holding.version, type: 'usd_wealth', currency: 'USD',
      chinaWealthRegCode: 'Z7000826001598', symbol: '26G2085H',
    });
    expect(changed.statusCode).toBe(200);
    await admin.post(sync, { holdingId });
    const after = await detail(holdingId);
    expect(after.holding.market).toMatchObject({ provider: 'chinawealth', quoteApplied: false });
    expect(after.events).toEqual(before.events);
    expect(after.summary.currentMarketCents).toBe(10110);
  });

  it('validates links, protects idempotency and detaches when an old client changes product or type', async () => {
    const { admin, draft, add, detail } = await fixture();
    for (const patch of [{ type: 'stock' }, { symbol: '' }, { symbol: 'invalid code' }, { chinaWealthRegCode: '133064A' }]) {
      expect((await admin.post(holdings, { ...draft, ...patch })).statusCode).toBe(400);
    }
    const id = await add({ id: crypto.randomUUID() });
    expect((await admin.post(holdings, { ...draft, id })).statusCode).toBe(200);
    expect((await admin.post(holdings, { ...draft, id, chinaWealthRegCode: '' })).statusCode).toBe(409);
    const patch = async (data: object) => {
      const response = await admin.patch(holdings + '/' + id, { version: (await detail(id)).holding.version, ...data });
      expect(response.statusCode).toBe(200);
      return response.json().holding.chinaWealthRegCode;
    };
    expect(await patch({ note: 'new' })).toBe(prodRegCode);
    expect(await patch({ symbol: '133064AM' })).toBe('');
    expect(await patch({ chinaWealthRegCode: prodRegCode })).toBe(prodRegCode);
    expect(await patch({ type: 'demand' })).toBe('');
    expect(fetchMarketQuotes).not.toHaveBeenCalled();
  });

  it('forbids opt-in and linked drafts in a non-CNY household', async () => {
    const { admin, draft, save } = await fixture('USD');
    expect((await save({ chinaWealthEnabled: true })).statusCode).toBe(400);
    expect((await admin.post(holdings, draft)).statusCode).toBe(400);
    expect((await admin.post(preview, share)).json()).toEqual({ ok: false, error: 'disabled' });
    expect((await admin.post(preview, { ...share, currency: 'USD' })).json()).toEqual({ ok: false, error: 'disabled' });
  });

  it('can link a legacy holding with missing units and detach it without losing the manual code or NAV', async () => {
    const { admin, add, save, detail } = await fixture();
    const id = await add({ chinaWealthRegCode: undefined, initialQuantity: undefined });
    await save({ chinaWealthEnabled: true });
    const patch = async (data: object) => {
      const { version } = (await detail(id)).holding;
      expect((await admin.patch(holdings + '/' + id, { version, ...data })).statusCode).toBe(200);
    };
    await patch({ chinaWealthRegCode: prodRegCode });
    expect((await detail(id)).holding.market.mode).toBe('missing_units');
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    await patch({ initialQuantity: '125' });
    expect((await detail(id)).holding.market.mode).toBe('ready');
    expect((await admin.post(sync, {})).json().items[0].status).toBe('updated');
    await patch({ chinaWealthRegCode: '' });
    const updated = await detail(id);
    expect(updated.holding).toMatchObject({ symbol: share.subShareCode, chinaWealthRegCode: '', market: { mode: 'manual' } });
    expect(updated.events[0]).toMatchObject({ provider: 'chinawealth', unitPrice: '1.011' });
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(1);
  });

  it('honors credential removal even when the saved switch is on and quotes are cached', async () => {
    const { app, admin, save, add } = await fixture();
    const id = await add();
    await save({ chinaWealthEnabled: true });
    await admin.post(preview, share);
    const offline = await createTestApp({
      dbClient: app.dbClient, env: { MARKET_CHINAWEALTH_SIGN_KEY: '' }, now: app.now,
    });
    apps.push(offline);
    const client = createSessionClient(offline, admin.cookieHeader);
    expect((await client.get(settings)).json()).toMatchObject({ chinaWealthEnabled: true, chinaWealthAvailable: false });
    expect((await client.get('/api/market/capabilities')).json().chinaWealthEnabled).toBe(false);
    expect((await client.get(holdings + '/' + id)).json().holding.market.mode).toBe('off');
    expect((await client.post(preview, share)).json()).toEqual({ ok: false, error: 'disabled' });
    expect((await client.post(sync, {})).json()).toEqual({ items: [] });
    await offline.market.runScheduled();
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(1);
  });

  it('records confirmed initial NAV on its own date and refuses to predate the first purchase', async () => {
    const { admin, draft, add, detail } = await fixture();
    const nav = { initialUnitPrice: '1.1', initialValuationOn: '2026-05-07' };
    const id = await add(nav);
    expect((await detail(id)).summary).toMatchObject({ lastValuationOn: nav.initialValuationOn, currentMarketCents: 11000 });
    const invalid = await admin.post(holdings, { ...draft, ...nav, firstBoughtOn: '2026-05-08' });
    expect(invalid.statusCode).toBe(400);
  });

  it('counts failed lookups and probes against the same quota and preserves manual valuations', async () => {
    const { admin, add, save, detail } = await fixture();
    await save({ chinaWealthEnabled: true });
    const holdingId = await add({ initialUnitPrice: '1.2' });
    const manual = await admin.post(sync, { holdingId });
    expect(manual.json().items[0]).toMatchObject({ status: 'manual' });
    expect((await detail(holdingId)).summary.currentMarketCents).toBe(12000);
    vi.mocked(previewChinaWealth).mockRejectedValue(new ProviderError('unavailable'));
    const limit = (await admin.get(settings)).json().quotas.chinawealth.perMinute;
    for (let i = 1; i < limit; i++) {
      expect((await admin.post(preview, { prodRegCode })).json()).toEqual({ ok: false, error: 'unavailable' });
    }
    expect((await admin.post(probe, { provider: 'chinawealth' })).json()).toEqual({ ok: false, error: 'quota' });
    expect(fetchMarketQuotes).toHaveBeenCalledTimes(1);
  });
});
