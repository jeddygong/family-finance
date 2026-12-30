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

async function fixture(currency: 'CNY' | 'USD' = 'CNY') {
  const app = await createTestApp({
    now: () => new Date('2026-05-08T12:30:00.000Z'),
    env: { MARKET_CHINAWEALTH_SIGN_KEY: key },
    marketFetch: async () => { throw new Error('No external requests in tests'); },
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
      chinaEnabled: false, chinaWealthEnabled: true, globalProvider: 'off', autoSync: false,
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
