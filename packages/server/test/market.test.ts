import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { marketCache, marketRequests, marketSettings } from '../src/db/schema';
import { reserveRequest } from '../src/modules/market/settings';
import { createTestApp } from './helpers/create-test-app';
import { createSessionClient, setupLedger, type SessionClient } from './helpers/api-client';

const settings = '/api/market/settings';
const capabilities = '/api/market/capabilities';
const probe = '/api/market/test';
const lookup = '/api/market/china-lookup';
const sync = '/api/market/sync';
const preview = '/api/market/fund-preview';
const china = { version: 0, globalProvider: 'off', chinaEnabled: true, autoSync: false };
const fund = { symbol: '018737', exchange: '' };
function navFeed(day: string, price: number) {
  const x = Date.parse(day + 'T00:00:00+08:00');
  return new Response('var fS_code="018737";var fS_name="测试债券C";' +
    'var Data_netWorthTrend=' + JSON.stringify([{ x, y: price }]) + ';');
}
const endpoint = 'https://example.org/quotes';
const enabled = { version: 0, globalProvider: 'custom', chinaEnabled: false, autoSync: true };
const apps: FastifyInstance[] = [];
const dirs: string[] = [];

function save(client: SessionClient, payload: object) {
  return client.request({ method: 'PUT', url: settings, payload });
}

async function fixture(databasePath = ':memory:', customUrl = endpoint) {
  const clock = { now: new Date('2026-05-08T12:30:00.000Z') };
  const calls: { url: URL; headers: Headers }[] = [];
  const scenario = {
    respond: async (url: URL) => Response.json(['07', '08'].map((day) => ({
      ...Object.fromEntries(url.searchParams), date: '2026-05-' + day, kind: 'close',
      unitPrice: day === '07' ? '10.50' : '11.00',
    }))),
  };
  const app = await createTestApp({
    now: () => clock.now,
    env: { MARKET_CUSTOM_URL: customUrl, DATABASE_PATH: databasePath, MARKET_CHINAWEALTH_SIGN_KEY: '', MARKET_CMB_AUTH_SN: '' },
    marketFetch: async (input, init) => {
      const url = new URL(input.toString());
      calls.push({ url, headers: new Headers(init?.headers) });
      return scenario.respond(url);
    },
  });
  apps.push(app);
  return { app, clock, calls, scenario };
}

async function household(path?: string) {
  const data = await fixture(path);
  const { admin, member, institutions, adminAccountId, memberAccountId, memberUser } = await setupLedger(data.app);
  async function create(extra: object = {}) {
    const res = await admin.post('/api/holdings', {
      institutionId: institutions[0]!.id, firstBoughtOn: '2026-05-06',
      type: 'stock', name: 'Private name', symbol: 'TEST', initialQuantity: '100',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '1000', note: 'Private note', ...extra,
    });
    expect(res.statusCode).toBe(201);
    return res.json().holding.id as string;
  }
  const detail = async (id: string) => (await admin.get('/api/holdings/' + id)).json();
  return { ...data, admin, member, create, detail, institutions, adminAccountId, memberAccountId, memberUser };
}

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('market connections', () => {
  it('restricts code lookups to admins and enabled sources, rejecting extra data before spending quota', async () => {
    const { app, admin, member, calls } = await household();
    const east = { provider: 'eastmoney', type: 'fund', symbol: fund.symbol };
    const bank = { provider: 'banks', bank: 'cmb', salesCode: '133064A' };
    const registry = { provider: 'chinawealth', prodRegCode: 'Z7001626000529', currency: 'CNY' };
    expect((await createSessionClient(app).post(lookup, east)).statusCode).toBe(401);
    expect((await member.post(lookup, east)).statusCode).toBe(403);
    for (const request of [east, bank, registry]) {
      expect((await admin.post(lookup, request)).json()).toEqual({ ok: false, error: 'disabled' });
    }
    await save(admin, { ...china, bankEnabled: true });
    expect((await admin.post(lookup, bank)).json()).toEqual({ ok: false, error: 'invalid_key' });
    for (const request of [
      { ...east, symbol: '123' }, { ...east, type: 'bond' }, { ...east, exchange: 'XSHG' },
      { ...bank, bank: 'unknown' }, { ...bank, salesCode: '../' }, { ...bank, apiKey: 'x' },
      { ...registry, subShareCode: '' }, { ...registry, currency: 'EUR' }, { ...registry, quantity: 5 },
    ]) {
      expect((await admin.post(lookup, request)).statusCode).toBe(400);
    }
    expect(calls).toHaveLength(0);
    expect(app.dbClient.db.select().from(marketRequests).all()).toEqual([]);
  });

  it('gets a fresh fund NAV or the requested mainland close without replacing cached holding prices', async () => {
    const { app, admin, calls, scenario } = await household();
    await save(admin, china);
    const east = { provider: 'eastmoney', type: 'fund', symbol: fund.symbol };
    scenario.respond = async () => navFeed('2026-05-07', 1.1234);
    await admin.post(preview, fund);
    const cached = () => app.dbClient.db.select().from(marketCache).all();
    const before = cached();
    expect(before).toHaveLength(1);
    scenario.respond = async () => navFeed('2026-05-08', 1.2345);
    const result = await admin.post(lookup, east);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.json()).toEqual({
      ok: true, kind: 'quote', symbol: fund.symbol, name: '测试债券C', currency: 'CNY', unitPrice: '1.2345', date: '2026-05-08',
    });
    expect((await admin.post(lookup, { ...east, type: 'etf', symbol: '600519' })).json())
      .toEqual({ ok: false, error: 'invalid_symbol' });
    for (const [type, symbol, market] of [['stock', '600519', 1], ['etf', '159915', 0]] as const) {
      scenario.respond = async () => Response.json({ data: { code: symbol, market, klines: ['2026-05-08,1,2.56'] } });
      expect((await admin.post(lookup, { ...east, type, symbol })).json()).toEqual({
        ok: true, kind: 'quote', symbol, currency: 'CNY', unitPrice: '2.56', date: '2026-05-08',
      });
      expect(calls.at(-1)?.url.searchParams.get('secid')).toBe(market + '.' + symbol);
    }
    expect(calls).toHaveLength(4);
    expect(cached()).toEqual(before);
    expect((await admin.get(settings)).json()).toMatchObject({ version: 1, lastSyncAt: null, quotas: { eastmoney: { used: 4 } } });
  });

  it('discards delayed settings lookups and applies the shared request budget even on failures', async () => {
    const { app, admin, calls, scenario } = await household();
    await save(admin, china);
    const input = { provider: 'eastmoney', type: 'fund', symbol: fund.symbol };
    scenario.respond = async () => navFeed('2026-04-20', 1.123);
    expect((await admin.post(lookup, input)).json()).toEqual({ ok: false, error: 'stale' });
    scenario.respond = async () => {
      await save(admin, { ...china, version: 1, autoSync: true });
      return navFeed('2026-05-08', 1.25);
    };
    expect((await admin.post(lookup, input)).json()).toEqual({ ok: false, error: 'conflict' });
    const quota = (await admin.get(settings)).json().quotas.eastmoney;
    expect(quota.used).toBe(2);
    for (let i = quota.used; i < quota.perMinute; i++) expect(reserveRequest(app.dbClient, 'eastmoney', app.now())).toBe(true);
    expect((await admin.post(lookup, input)).json()).toEqual({ ok: false, error: 'quota' });
    expect(calls).toHaveLength(2);
  });

  it('keeps direct bank quotes independent of ChinaWealth, private keys and older client saves', async () => {
    const { app, admin, member, calls } = await household();
    const disabled = (await admin.get(settings)).json();
    expect(disabled).toMatchObject({ bankEnabled: false, cmbAvailable: false, quotas: { banks: { used: 0 } } });
    const input = { ...china, chinaEnabled: false, bankEnabled: true };
    expect((await member.post(probe, { provider: 'banks' })).statusCode).toBe(403);
    expect((await admin.post(probe, { provider: 'banks' })).statusCode).toBe(400);
    expect((await save(member, input)).statusCode).toBe(403);
    expect((await save(admin, { ...input, globalProvider: 'banks' })).statusCode).toBe(400);
    expect((await save(admin, { ...input, cmbAvailable: true })).statusCode).toBe(400);
    expect((await save(admin, input)).json()).toMatchObject({ bankEnabled: true, chinaWealthEnabled: false });
    expect((await admin.post(probe, { provider: 'banks', apiKey: 'not-allowed' })).statusCode).toBe(400);
    expect((await save(admin, { ...china, version: 1 })).json()).toMatchObject({ bankEnabled: true, chinaEnabled: true });
    expect((await member.get(capabilities)).json()).toMatchObject({ bankEnabled: true, cmbAvailable: false });
    expect(reserveRequest(app.dbClient, 'banks', app.now())).toBe(true);
    expect((await admin.get(settings)).json().quotas).toMatchObject({ banks: { used: 1 }, chinawealth: { used: 0 } });
    expect((await save(admin, { ...china, bankEnabled: false, version: 2 })).json()).toMatchObject({
      bankEnabled: false, chinaEnabled: true,
    });
    expect(calls).toHaveLength(0);
  });

  it('keeps CMB configuration server-side and rejects bank access for non-CNY households', async () => {
    const secret = 'test-only-bank-setting';
    const app = await createTestApp({ env: { MARKET_CMB_AUTH_SN: secret } });
    apps.push(app);
    const { admin, member } = await setupLedger(app, { currency: 'USD' });
    for (const res of [await admin.get(settings), await member.get(capabilities)]) {
      expect(res.json()).toMatchObject({ bankEnabled: false, cmbAvailable: true });
      expect(res.body).not.toContain(secret);
    }
    expect((await save(admin, { ...china, chinaEnabled: false, bankEnabled: true })).statusCode).toBe(400);
    expect((await admin.post(lookup, { provider: 'banks', bank: 'cmb', salesCode: '133064A' })).json())
      .toEqual({ ok: false, error: 'disabled' });
    expect((await member.get(capabilities)).json().bankEnabled).toBe(false);
  });

  it('rejects ChinaWealth probes and configuration when the server has no signing key', async () => {
    const { admin, calls } = await household();
    const before = (await save(admin, china)).json();
    expect(before).toMatchObject({ chinaWealthEnabled: false, chinaWealthAvailable: false, quotas: { chinawealth: { used: 0 } } });
    const current = { ...china, version: before.version };
    expect((await save(admin, { ...current, globalProvider: 'chinawealth' })).statusCode).toBe(400);
    expect((await save(admin, { ...current, chinaWealthEnabled: true })).statusCode).toBe(400);
    expect((await admin.post(probe, { provider: 'chinawealth' })).statusCode).toBe(400);
    expect((await admin.get(settings)).json()).toEqual(before);
    expect(calls).toHaveLength(0);
  });

  it('can still preview a confirmed NAV using a v1.5.5 cache key and payload without refetching', async () => {
    const { app, admin, calls, clock } = await household();
    expect((await save(admin, china)).statusCode).toBe(200);
    // Keep the old on-disk format independent of the current cache writer.
    app.dbClient.sqlite.prepare('INSERT INTO market_cache (instrument, fetched_at, quotes) VALUES (?, ?, ?)').run(
      '["eastmoney","018737","","CNY"]', clock.now.getTime() - 60_000,
      JSON.stringify([{
        symbol: '018737', exchange: '', currency: 'CNY', provider: 'eastmoney', fundName: '测试债券C',
        unitPrice: '1.1234', date: '2026-05-07', kind: 'nav',
      }]),
    );
    expect((await admin.post(preview, fund)).json()).toEqual({
      ok: true, symbol: '018737', name: '测试债券C', unitPrice: '1.1234', date: '2026-05-07',
    });
    expect(calls).toHaveLength(0);
  });

  it('only previews opted-in six-digit mainland funds, without needing units or creating a holding', async () => {
    const { app, admin, member, calls, scenario } = await household();
    expect((await createSessionClient(app).post(preview, fund)).statusCode).toBe(401);
    expect((await member.post(preview, fund)).json()).toEqual({ ok: false, error: 'disabled' });
    await save(admin, china);
    for (const invalid of [{ symbol: '18737' }, { ...fund, exchange: 'SH' }, { ...fund, quantity: '1' }]) {
      expect((await member.post(preview, invalid)).statusCode).toBe(400);
    }
    expect(calls).toHaveLength(0);
    scenario.respond = async () => navFeed('2026-05-07', 1.1234);
    const res = await member.post(preview, fund);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      ok: true, symbol: '018737', name: '测试债券C', unitPrice: '1.1234', date: '2026-05-07',
    });
    expect((await admin.post(preview, fund)).json()).toEqual(res.json());
    expect(calls.map(call => call.url.href)).toEqual(['https://fund.eastmoney.com/pingzhongdata/018737.js']);
    expect((await admin.get('/api/holdings')).json().groups).toEqual([]);
  });

  it('rejects stale and invalid data, and does not reuse a preview after disabling the source', async () => {
    const { admin, calls, scenario } = await household();
    await save(admin, china);
    scenario.respond = async () => navFeed('2026-04-20', 1.12);
    expect((await admin.post(preview, fund)).json()).toEqual({ ok: false, error: 'stale' });
    scenario.respond = async () => new Response('no confirmed NAV');
    expect((await admin.post(preview, fund)).json()).toEqual({ ok: false, error: 'no_data' });
    scenario.respond = async () => navFeed('2026-05-08', 1.12);
    expect((await admin.post(preview, fund)).json().ok).toBe(true);
    await save(admin, { ...china, version: 1, chinaEnabled: false });
    expect((await admin.post(preview, fund)).json().error).toBe('disabled');
    expect(calls).toHaveLength(3);
  });

  it('saves the NAV on its actual date, validates dates on create and retry, and rechecks an older close', async () => {
    const { admin, scenario, calls, detail, institutions, adminAccountId } = await household();
    await save(admin, china);
    scenario.respond = async () => navFeed('2026-05-07', 1.1);
    const nav = (await admin.post(preview, fund)).json();
    const draft = {
      ...fund, id: crypto.randomUUID(), type: 'fund', name: nav.name, firstBoughtOn: '2026-05-06',
      institutionId: institutions[0]!.id, funding: 'historical', defaultAccountId: adminAccountId,
      initialAmount: '100', initialQuantity: '100', initialUnitPrice: nav.unitPrice, initialValuationOn: nav.date,
    };
    const add = (initialValuationOn: string) => admin.post('/api/holdings', { ...draft, initialValuationOn });
    for (const date of ['2026-05-05', '2026-05-09', 'not-a-date']) expect((await add(date)).statusCode).toBe(400);
    const res = await add(nav.date);
    expect(res.statusCode).toBe(201);
    expect(res.json().summary).toMatchObject({ lastValuationOn: nav.date, currentMarketCents: 11000, dailyGainCents: null });
    expect((await add(nav.date)).statusCode).toBe(200);
    expect((await add('2026-05-08')).statusCode).toBe(409);
    const scope = { holdingId: draft.id };
    expect((await admin.post(sync, scope)).json().items[0]).toMatchObject({ cached: true, status: 'manual' });
    scenario.respond = async () => navFeed('2026-05-08', 1.13);
    expect((await admin.post(sync, scope)).json().items[0].status).toBe('updated');
    expect((await detail(draft.id)).summary).toMatchObject({ currentMarketCents: 11300, dailyGainCents: 300 });
    expect(calls).toHaveLength(2);
  });

  it('restricts manual portfolio refresh to the selected owner', async () => {
    const { admin, create, calls, memberAccountId, memberUser } = await household();
    await create();
    const id = await create({ ownerUserId: memberUser.id, defaultAccountId: memberAccountId, symbol: 'OTHER' });
    expect((await save(admin, enabled)).statusCode).toBe(200);
    const result = await admin.post(sync, { memberId: memberUser.id });
    expect(result.json().items).toMatchObject([{ holdingId: id, status: 'updated' }]);
    expect(calls).toHaveLength(1);
  });

  it('exposes only the provider selection and automatic sync preference to signed-in family members', async () => {
    const { app, admin, member, calls } = await household();
    expect((await createSessionClient(app).get(capabilities)).statusCode).toBe(401);
    expect((await member.get(capabilities)).json()).toEqual({
      chinaEnabled: false, chinaWealthEnabled: false, bankEnabled: false, cmbAvailable: false,
      goldEnabled: false, globalProvider: 'off', autoSync: true,
    });
    const selection = { chinaEnabled: true, globalProvider: 'custom', autoSync: false };
    expect((await save(admin, { ...selection, version: 0, keys: { custom: 'test-only' } })).statusCode).toBe(200);
    for (const client of [admin, member]) {
      const response = await client.get(capabilities);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        ...selection, chinaWealthEnabled: false, bankEnabled: false, cmbAvailable: false, goldEnabled: false,
      });
      expect(response.headers['cache-control']).toBe('no-store');
    }
    expect((await member.get(settings)).statusCode).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('keeps setup offline, restricts configuration to admins and enforces permissions on held assets', async () => {
    const { admin, member, calls, app, create, detail } = await household();
    const holdingId = await create();
    expect((await admin.get(settings)).json()).toMatchObject({
      globalProvider: 'off', chinaEnabled: false, version: 0, keys: { custom: false, twelve: false, alpha: false },
    });
    expect((await member.get(settings)).statusCode).toBe(403);
    expect((await save(member, enabled)).statusCode).toBe(403);
    expect((await member.post(probe, { provider: 'custom' })).statusCode).toBe(403);
    expect((await createSessionClient(app).post(sync, {})).statusCode).toBe(401);
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    await app.market.runScheduled();
    expect((await detail(holdingId)).holding.market.mode).toBe('off');
    expect((await save(admin, { ...enabled, customUrl: 'https://other.example.org' })).statusCode).toBe(400);
    expect((await save(admin, { ...enabled, globalProvider: 'yahoo' })).statusCode).toBe(400);
    expect((await admin.post(probe, { provider: 'yahoo' })).statusCode).toBe(400);
    expect((await save(admin, { ...enabled, globalProvider: 'twelve' })).statusCode).toBe(400);
    expect((await save(admin, { ...enabled, globalProvider: 'alpha' })).statusCode).toBe(400);
    expect((await save(admin, enabled)).statusCode).toBe(200);
    expect((await save(admin, enabled)).statusCode).toBe(409);
    expect((await member.post(sync, { holdingId })).statusCode).toBe(403);
    expect((await member.post(sync, {})).json()).toEqual({ items: [] });
    expect(calls).toHaveLength(0);
  });

  it('stores API keys encrypted across restarts, supports testing drafts, clearing and initial gain colors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-market-'));
    dirs.push(dir);
    const path = join(dir, 'local.db');
    const { app, calls } = await fixture(path);
    const admin = createSessionClient(app);
    const setup = await admin.post('/api/setup', {
      familyName: 'Ledger', nickname: 'Alex', email: 'me@example.org', password: 'Test1234!',
      currency: 'USD', gainColor: 'green-up',
    });
    expect(setup.json().preferences.gainColor).toBe('green-up');
    expect((await save(admin, { ...enabled, chinaEnabled: true })).statusCode).toBe(400);
    const key = 'fixture-secret-value';
    const response = await save(admin, { ...enabled, keys: { custom: key } });
    expect(response.json()).toMatchObject({ version: 1, keys: { custom: true } });
    expect(response.body).not.toContain(key);
    expect(app.dbClient.db.select().from(marketSettings).get()?.credentials.custom).not.toContain(key);
    expect(statSync(path + '.market.key').mode & 0o777).toBe(0o600);
    const test = await admin.post(probe, { provider: 'custom', apiKey: 'unsaved' });
    expect(test.json()).toMatchObject({ ok: true, date: '2026-05-08' });
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer unsaved');
    expect(app.dbClient.sqlite.prepare('SELECT id FROM holding_events').all()).toHaveLength(0);
    await apps.pop()!.close();
    const next = await fixture(path);
    const again = createSessionClient(next.app, admin.cookieHeader);
    expect((await again.post(probe, { provider: 'custom' })).json().ok).toBe(true);
    expect(next.calls[0]?.headers.get('authorization')).toBe('Bearer ' + key);
    expect((await again.get(settings)).json().quotas.custom.used).toBe(2);
    expect((await save(again, { ...enabled, version: 1, keys: { custom: null } })).json().keys.custom).toBe(false);
    await again.post(probe, { provider: 'custom' });
    expect(next.calls[1]?.headers.has('authorization')).toBe(false);
  });

  it('allows the mainland and gold sources 500 requests each per rolling 24 hours independently', async () => {
    const { app, admin, clock } = await household();
    const now = clock.now.getTime();
    const sources = ['chinawealth', 'banks', 'eastmoney', 'xaus'] as const;
    for (const provider of sources) {
      app.dbClient.db.insert(marketRequests).values(Array.from({ length: 499 }, (_, i) => ({
        provider, requestedAt: now - (i + 1) * 120_000,
      }))).run();
      expect(reserveRequest(app.dbClient, provider, clock.now)).toBe(true);
      expect(reserveRequest(app.dbClient, provider, clock.now)).toBe(false);
    }
    expect((await admin.get(settings)).json().quotas).toMatchObject({
      chinawealth: { used: 500, limit: 500, perMinute: 4 },
      banks: { used: 500, limit: 500, perMinute: 8 },
      eastmoney: { used: 500, limit: 500, perMinute: 10 },
      xaus: { used: 500, limit: 500, perMinute: 4 },
    });
    const firstExpiry = now - 499 * 120_000 + 86_400_000;
    for (const provider of sources) {
      expect(reserveRequest(app.dbClient, provider, new Date(firstExpiry - 1))).toBe(false);
    }
    for (const provider of sources) {
      expect(reserveRequest(app.dbClient, provider, new Date(firstExpiry))).toBe(true);
      expect(reserveRequest(app.dbClient, provider, new Date(firstExpiry))).toBe(false);
    }
  });

  it('counts failures and tests against a shared minute and rolling daily budget', async () => {
    const { admin, calls, clock, scenario } = await household();
    scenario.respond = async () => { throw new Error('do-not-echo'); };
    const attempt = async () => (await admin.post(probe, { provider: 'alpha', apiKey: 'example' })).json();
    for (let batch = 0; batch < 5; batch++) {
      for (let i = 0; i < 5; i++) expect(await attempt()).toEqual({ ok: false, error: 'unavailable' });
      expect(await attempt()).toEqual({ ok: false, error: 'quota' });
      clock.now = new Date(clock.now.getTime() + 61000);
    }
    expect(await attempt()).toEqual({ ok: false, error: 'quota' });
    expect(calls).toHaveLength(25);
    clock.now = new Date(clock.now.getTime() + 86400000);
    expect(await attempt()).toEqual({ ok: false, error: 'unavailable' });
  });
});

describe('gold spot prices', () => {
  const selection = { version: 0, globalProvider: 'off', chinaEnabled: false, autoSync: true };
  const gold = { ...selection, goldEnabled: true };
  const provider = 'xaus';
  function spot(observed: Date, price = 765.0424) {
    const asOf = observed.toISOString();
    return Response.json({
      xau: { price, currency: 'CNY', unit: 'gram' }, price_as_of: asOf,
      data_state: { status: 'fresh', as_of: asOf }, stale: false, fx_stale: false,
    });
  }

  it('requires admin opt-in for probes and sync, and preserves the preference on older client saves', async () => {
    const { admin, member, create, app, calls, clock, scenario } = await household();
    const holdingId = await create({ type: 'gold', symbol: '' });
    expect((await admin.get(settings)).json().goldEnabled).toBe(false);
    expect((await save(member, gold)).statusCode).toBe(403);
    expect((await save(admin, { ...selection, globalProvider: provider })).statusCode).toBe(400);
    expect((await admin.post(probe, { provider })).statusCode).toBe(400);
    expect((await admin.post(sync, { holdingId })).json().items).toEqual([]);
    expect((await save(admin, gold)).json().goldEnabled).toBe(true);
    expect((await save(admin, { ...selection, version: 1, autoSync: false })).json().goldEnabled).toBe(true);
    expect((await member.get(capabilities)).json()).toMatchObject({ goldEnabled: true, autoSync: false });
    expect((await member.post(probe, { provider })).statusCode).toBe(403);
    expect((await admin.post(probe, { provider, apiKey: 'unused' })).statusCode).toBe(400);
    await app.market.runScheduled();
    expect(calls).toHaveLength(0);
    clock.now = new Date('2026-05-08T16:10:00Z');
    scenario.respond = async () => spot(clock.now);
    expect((await admin.post(probe, { provider })).json()).toMatchObject({
      ok: true, symbol: 'XAU', date: '2026-05-09', unitPrice: '765.0424', currency: 'CNY',
    });
    expect((await admin.post(sync, { holdingId })).json().items[0]).toMatchObject({ status: 'updated', date: '2026-05-09' });
    expect((await save(admin, { ...selection, version: 2, goldEnabled: false })).json().goldEnabled).toBe(false);
    expect((await admin.post(probe, { provider })).statusCode).toBe(400);
    expect((await admin.post(sync, {})).json().items).toEqual([]);
    expect(calls.map(c => c.url.pathname)).toEqual(['/api/v1/spot', '/api/v1/spot', '/api/v1/history']);
  });

  it('schedules gold alone, shares one per-gram quote and leaves missing units, other currencies and manual marks alone', async () => {
    const { admin, create, detail, app, calls, clock, scenario } = await household();
    const first = await create({ type: 'gold', symbol: '', initialQuantity: '1.5' });
    const second = await create({ type: 'gold', symbol: 'PRIVATE', exchange: 'Local', initialQuantity: '2' });
    const missing = await create({ type: 'gold', initialQuantity: undefined });
    const foreign = await create({ type: 'gold', currency: 'USD', initialAmountCurrency: 'CNY' });
    const manual = await create({ type: 'gold', symbol: 'BAR' });
    expect((await admin.post('/api/holdings/' + manual + '/events', { type: 'valuation', amount: '1200' })).statusCode).toBe(201);
    await save(admin, gold);
    scenario.respond = async () => spot(clock.now);
    await app.market.runScheduled();
    expect(calls.map(c => c.url.pathname)).toEqual(['/api/v1/spot', '/api/v1/history']);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ currency: 'CNY', unit: 'gram', compact: '1' });
    expect(calls[0]!.headers.has('authorization')).toBe(false);
    expect((await detail(first)).summary.currentMarketCents).toBe(114756);
    expect((await detail(second)).summary.currentMarketCents).toBe(153008);
    expect((await detail(second)).holding.market).toMatchObject({ provider, quoteApplied: true, autoSync: true });
    expect((await detail(missing)).holding.market.mode).toBe('missing_units');
    expect((await detail(foreign)).holding.market.provider).toBeNull();
    expect((await detail(manual)).summary.currentMarketCents).toBe(120000);
    expect((await detail(manual)).holding.market.quoteApplied).toBe(false);
    expect((await admin.get(settings)).json().quotas.xaus.used).toBe(2);
  });

  it('fills a missing close once at the dated FX rate, preserving manual, deleted and prior intraday prices', async () => {
    const { admin, create, calls, detail, clock, scenario } = await household();
    const createGold = () => create({ type: 'gold', symbol: '', initialQuantity: '2' });
    const first = await createGold();
    const manual = await createGold();
    const live = await createGold();
    const eventUrl = (id: string) => '/api/holdings/' + id + '/events';
    await admin.post(eventUrl(manual), { type: 'valuation', occurredOn: '2026-05-07', amount: '1480' });
    await save(admin, gold);
    clock.now = new Date('2026-05-07T12:30:00Z');
    scenario.respond = async () => spot(clock.now, 741);
    await admin.post(sync, { holdingId: live });
    clock.now = new Date('2026-05-08T12:30:00Z');
    calls.length = 0;
    scenario.respond = async url => {
      if (url.pathname === '/api/v1/history') return Response.json({
        symbol: 'XAUUSD', currency: 'USD', interval: 'daily', unit: 'troy_oz',
        first_party_from: '2026-05-01', updated_at: clock.now.toISOString(),
        data_state: { status: 'fresh', source: 'archive' },
        points: [{ d: '2026-05-05', c: 3000 }, { d: '2026-05-07', c: 3110.34768 }, { d: '2026-05-08', c: 3333 }],
      });
      if (url.hostname === 'www.ecb.europa.eu') return new Response(`<Cube>
        <Cube time="2026-05-08"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.5"/></Cube>
        <Cube time="2026-05-07"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.1"/></Cube>
        <Cube time="2026-05-05"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.0"/></Cube>
      </Cube>`);
      return spot(clock.now, 735);
    };
    await admin.post(sync, {});
    const updated = await detail(first);
    expect(updated.summary).toMatchObject({ currentMarketCents: 147000, dailyGainCents: 5000, cumulativeGainCents: 47000 });
    expect(updated.events).toHaveLength(3);
    expect(updated.events[1]).toMatchObject({ provider: 'xaus', amountCents: 142000, unitPrice: '710' });
    expect((await detail(manual)).summary.dailyGainCents).toBe(-1000);
    expect((await detail(live)).summary.dailyGainCents).toBe(-1200);
    await admin.post(sync, {});
    expect((await detail(first)).events).toEqual(updated.events);
    await admin.delete(eventUrl(first) + '/' + updated.events[1].id);
    await admin.post(sync, {});
    expect((await detail(first)).summary).toMatchObject({
      dailyGainCents: null, latestGain: { kind: 'interval', fromDate: '2026-05-06', gainCents: 47000 },
    });
    expect(calls).toHaveLength(3);
  });

  it('skips an incompatible historical price without losing the next close or the live price', async () => {
    const { admin, create, detail, clock, scenario } = await household();
    const holdingId = await create({ type: 'gold', symbol: '', initialQuantity: '2', firstBoughtOn: '2026-05-01' });
    const event = await admin.post('/api/holdings/' + holdingId + '/events', {
      type: 'redeem_part', amount: '900', quantity: '1.8', funding: 'historical', occurredOn: '2026-05-04',
    });
    expect(event.statusCode).toBe(201);
    await save(admin, gold);
    scenario.respond = async url => {
      if (url.pathname === '/api/v1/history') return Response.json({
        symbol: 'XAUUSD', currency: 'USD', interval: 'daily', unit: 'troy_oz',
        first_party_from: '2026-05-01', updated_at: clock.now.toISOString(),
        data_state: { status: 'fresh', source: 'archive' },
        points: [{ d: '2026-05-02', c: 1800 }, { d: '2026-05-07', c: 3110.34768 }],
      });
      if (url.hostname === 'www.ecb.europa.eu') return new Response(`<Cube>
        <Cube time="2026-05-07"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7"/></Cube>
        <Cube time="2026-05-01"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7"/></Cube>
      </Cube>`);
      return spot(clock.now, 750);
    };
    expect((await admin.post(sync, { holdingId })).json().items[0].status).toBe('updated');
    const after = await detail(holdingId);
    expect(after.events.map((e: { occurredOn: string }) => e.occurredOn)).toEqual([
      '2026-05-08', '2026-05-07', '2026-05-04', '2026-05-01',
    ]);
    expect(after.summary).toMatchObject({ dailyGainCents: 1000, currentMarketCents: 15000, quantity: '0.2' });
  });

  it('reuses a spot price for one minute, then updates the same valuation and rejects older intraday observations', async () => {
    const { admin, create, app, detail, calls, clock, scenario } = await household();
    const holdingId = await create({ type: 'gold', symbol: '', initialQuantity: '1' });
    await save(admin, gold);
    const refresh = async () => (await admin.post(sync, { holdingId })).json().items[0];
    scenario.respond = async () => spot(clock.now, 750);
    expect(await refresh()).toMatchObject({ status: 'updated', cached: false });
    clock.now = new Date('2026-05-08T12:30:59Z');
    expect(await refresh()).toMatchObject({ status: 'unchanged', cached: true });
    clock.now = new Date('2026-05-08T12:31:00Z');
    scenario.respond = async () => spot(clock.now, 751);
    expect(await refresh()).toMatchObject({ status: 'updated', cached: false });
    const updated = await detail(holdingId);
    expect(updated.events).toHaveLength(2);
    expect(updated.summary.currentMarketCents).toBe(75100);
    const cached = () => app.dbClient.db.select().from(marketCache).get();
    const prior = cached();
    await save(admin, { ...selection, version: 1, autoSync: false });
    clock.now = new Date('2026-05-08T12:32:00Z');
    scenario.respond = async () => spot(new Date('2026-05-08T12:30:30Z'), 749);
    expect(await refresh()).toMatchObject({ status: 'failed', error: 'stale' });
    expect(cached()).toEqual(prior);
    expect((await detail(holdingId)).events).toEqual(updated.events);
    expect(calls.filter(c => c.url.pathname === '/api/v1/spot')).toHaveLength(3);
    expect(calls.filter(c => c.url.pathname === '/api/v1/history')).toHaveLength(2);
  });

  it('uses the weight after same-day trades without changing the earlier spot valuation', async () => {
    const { admin, create, detail, clock, scenario } = await household();
    const holdingId = await create({ type: 'gold', symbol: '', initialQuantity: '2' });
    await save(admin, gold);
    scenario.respond = async () => spot(clock.now, 750);
    const refresh = async () => (await admin.post(sync, { holdingId })).json().items[0];
    const trade = async (type: string, amount: string) => {
      const response = await admin.post('/api/holdings/' + holdingId + '/events', {
        type, amount, quantity: '1', funding: 'historical',
      });
      expect(response.statusCode).toBe(201);
    };
    await refresh();
    await trade('buy_more', '730');
    expect(await refresh()).toMatchObject({ status: 'updated', cached: true });
    expect((await detail(holdingId)).summary.currentMarketCents).toBe(225000);
    await trade('redeem_part', '760');
    clock.now = new Date('2026-05-08T12:32:00Z');
    scenario.respond = async () => spot(clock.now, 755);
    expect(await refresh()).toMatchObject({ status: 'updated', cached: false });
    expect(await refresh()).toMatchObject({ status: 'unchanged' });
    const after = await detail(holdingId);
    expect(after.summary.currentMarketCents).toBe(151000);
    expect(after.events.filter((e: { provider: string }) => e.provider === provider)
      .map((e: { amountCents: number }) => e.amountCents)).toEqual([151000, 225000, 150000]);
  });

  it.each([
    ['close', '2026-05-08T12:30:00Z'],
    ['spot', '2026-05-08T12:14:59Z'],
  ] as const)('ignores a cached %s with the wrong kind or an expired observation even if just fetched', async (kind, asOf) => {
    const { admin, create, app, clock, scenario, detail, calls } = await household();
    const holdingId = await create({ type: 'gold', symbol: '', initialQuantity: '1' });
    await save(admin, gold);
    app.dbClient.db.insert(marketCache).values({
      instrument: '["xaus","XAU","GRAM","CNY"]', fetchedAt: clock.now.getTime(),
      quotes: [{
        provider, symbol: 'XAU', exchange: 'GRAM', currency: 'CNY', kind, unitPrice: '650',
        date: '2026-05-08', asOf,
      }],
    }).run();
    scenario.respond = async () => spot(clock.now, 752);
    expect((await admin.post(sync, { holdingId })).json().items[0]).toMatchObject({ status: 'updated', cached: false });
    expect(calls.map(c => c.url.pathname)).toEqual(['/api/v1/spot', '/api/v1/history']);
    expect((await detail(holdingId)).summary.currentMarketCents).toBe(75200);
  });
});

describe('confirmed market valuations', () => {
  it('recognizes a fund trading weekend but does not bridge a known missing NAV', async () => {
    const { admin, create, clock, detail, scenario } = await household();
    clock.now = new Date('2026-05-11T12:30:00Z');
    const holdingId = await create({ ...fund, type: 'fund' });
    await save(admin, china);
    const price = (day: string, y: number | null) => ({ x: Date.parse(day + 'T00:00:00+08:00'), y });
    const rows = [price('2026-05-08', 10), price('2026-05-11', 10.1)];
    scenario.respond = async () => new Response('var fS_code="018737";var fS_name="测试基金";var Data_netWorthTrend=' +
      JSON.stringify(rows) + ';');
    await admin.post(sync, { holdingId });
    const after = await detail(holdingId);
    expect(after.events[0].previousQuoteDate).toBe('2026-05-08');
    expect(after.summary).toMatchObject({ dailyGainCents: 1000, latestGain: { kind: 'daily', basis: 'trading' } });
    // At a moving window boundary, keep the old link unless the feed explicitly reports a gap.
    rows.shift();
    clock.now = new Date('2026-05-11T13:30:00Z');
    await admin.post(sync, { holdingId });
    expect((await detail(holdingId)).events).toEqual(after.events);
    rows.unshift(price('2026-05-10', null));
    clock.now = new Date('2026-05-11T14:30:00Z');
    await admin.post(sync, { holdingId });
    const missing = await detail(holdingId);
    expect(missing.events[0].previousQuoteDate).toBeNull();
    expect(missing.summary).toMatchObject({ dailyGainCents: null, latestGain: { kind: 'interval', gainCents: 1000 } });
  });

  it('scopes failed-only retries to editable transient failures and groups identical instruments', async () => {
    const { admin, member, create, scenario, calls, detail, memberUser, memberAccountId } = await household();
    const ok = await create({ symbol: 'OK' });
    const failed = await create({ symbol: 'DOWN' });
    const waiting = await create({ symbol: 'PENDING' });
    const invalid = await create({ symbol: 'BAD' });
    const owned = { ownerUserId: memberUser.id, defaultAccountId: memberAccountId, symbol: 'DOWN' };
    const first = await create(owned);
    const second = await create(owned);
    await save(admin, enabled);
    const good = scenario.respond;
    scenario.respond = async url => {
      switch (url.searchParams.get('symbol')) {
        case 'DOWN': return new Response('offline', { status: 503 });
        case 'PENDING': return new Response('', { status: 404 });
        case 'BAD': return new Response('', { status: 400 });
        default: return good(url);
      }
    };
    expect((await admin.post(sync, { failedOnly: true })).json()).toEqual({ items: [] });
    expect((await admin.post(sync, {})).json().items).toHaveLength(6);
    expect(calls).toHaveLength(4);
    expect((await detail(ok)).holding.market).toMatchObject({ quoteApplied: true, error: null });
    expect((await detail(waiting)).holding.market.error).toBe('no_data');
    expect((await detail(invalid)).holding.market.error).toBe('invalid_symbol');
    scenario.respond = good;
    expect((await member.post(sync, { failedOnly: true, holdingId: failed })).statusCode).toBe(403);
    const retried = (await admin.post(sync, { failedOnly: true, memberId: memberUser.id })).json();
    expect(retried.items.map((item: { holdingId: string }) => item.holdingId).sort()).toEqual([first, second].sort());
    expect(calls).toHaveLength(5);
    expect((await member.post(sync, { failedOnly: true })).json()).toEqual({ items: [] });
    expect((await detail(failed)).holding.market.error).toBe('unavailable');
    expect((await admin.post(sync, { failedOnly: true })).json().items).toMatchObject([
      { holdingId: failed, status: 'updated', cached: false },
    ]);
    expect((await admin.post(sync, { failedOnly: true })).json()).toEqual({ items: [] });
    expect(calls).toHaveLength(6);
  });

  it('pauses a challenged provider for an hour, preserves saved prices and leaves other providers available', async () => {
    const { app, admin, create, clock, scenario, detail, calls } = await household();
    const holdingId = await create();
    const other = await create({ symbol: 'ABCD' });
    await save(admin, { ...enabled, chinaEnabled: true });
    const good = scenario.respond;
    await admin.post(sync, { holdingId });
    const before = await detail(holdingId);
    clock.now = new Date('2026-05-08T12:50:00Z');
    scenario.respond = async () => new Response('<html>CAPTCHA</html>');
    expect((await admin.post(sync, { holdingId })).json().items).toMatchObject([
      { holdingId, status: 'failed', error: 'restricted' },
    ]);
    expect((await detail(holdingId)).events).toEqual(before.events);
    expect((await detail(holdingId)).holding.market).toMatchObject({
      error: 'restricted', pausedUntil: '2026-05-08T13:50:00.000Z',
      lastSuccessAt: '2026-05-08T12:30:00.000Z', quoteDate: '2026-05-08',
    });
    expect((await detail(other)).holding.market).toMatchObject({ error: null, pausedUntil: '2026-05-08T13:50:00.000Z' });
    clock.now = new Date('2026-05-08T13:10:00Z');
    await app.market.runScheduled();
    expect((await admin.post(sync, { failedOnly: true })).json()).toEqual({ items: [] });
    expect((await admin.post(sync, { holdingId: other })).json()).toEqual({ items: [] });
    expect((await admin.post(probe, { provider: 'custom' })).json()).toEqual({ ok: false, error: 'restricted' });
    expect(calls).toHaveLength(2);
    scenario.respond = async () => navFeed('2026-05-08', 1.23);
    expect((await admin.post(preview, fund)).json().ok).toBe(true);
    clock.now = new Date('2026-05-08T13:50:00Z');
    scenario.respond = good;
    expect((await admin.post(sync, { failedOnly: true })).json().items).toMatchObject([
      { holdingId, status: 'unchanged' },
    ]);
    expect((await detail(holdingId)).holding.market.pausedUntil).toBeUndefined();
    expect(calls).toHaveLength(4);
  });

  it('keeps upstream limits in force after a restart without charging more requests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-market-pause-'));
    dirs.push(dir);
    const path = join(dir, 'local.db');
    const { admin, create, scenario } = await household(path);
    const holdingId = await create();
    await save(admin, enabled);
    scenario.respond = async () => new Response('', { status: 429 });
    expect((await admin.post(sync, { holdingId })).json().items[0].error).toBe('restricted');
    await apps.pop()!.close();
    const next = await fixture(path);
    const again = createSessionClient(next.app, admin.cookieHeader);
    expect((await again.post(sync, {})).json()).toEqual({ items: [] });
    expect((await again.post(probe, { provider: 'custom' })).json()).toEqual({ ok: false, error: 'restricted' });
    expect(next.calls).toHaveLength(0);
    expect((await again.get(settings)).json().quotas.custom.used).toBe(1);
  });

  it('keeps bank products, money market funds and gold out of built-in feeds even with six-digit codes or units', async () => {
    const { admin, create, detail, app, calls } = await household();
    expect((await save(admin, {
      ...enabled, chinaEnabled: true, globalProvider: 'yahoo', yahooAuthorized: true,
    })).statusCode).toBe(200);
    const blank = await create({ type: 'bank_wealth', symbol: '', initialQuantity: undefined });
    expect((await detail(blank)).holding.market.mode).toBe('manual');
    for (const type of ['bank_wealth', 'demand', 'money_market', 'gold']) {
      const manual = await create({ type, symbol: '133064A', initialQuantity: undefined });
      const coded = await create({ type, symbol: '133064A' });
      const withUnits = await create({ type, symbol: '000001', exchange: 'CN' });
      for (const id of [manual, coded, withUnits]) {
        expect((await detail(id)).holding.market).toMatchObject({
          mode: type === 'bank_wealth' ? 'manual' : 'unsupported', provider: null, autoSync: false,
        });
      }
      expect((await admin.post(sync, { holdingId: withUnits })).json()).toEqual({ items: [] });
    }
    await app.market.runScheduled();
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    expect(calls).toHaveLength(0);
  });

  it('only shows a daily bank gain in the list when consecutive values are available through today', async () => {
    const { admin, create, clock } = await household();
    const id = await create({ type: 'bank_wealth', symbol: '133064A', initialQuantity: undefined });
    const summary = async () => (await admin.get('/api/holdings')).json().groups[0].items[0].summary;
    const mark = async (occurredOn: string, amount: string) => {
      expect((await admin.post('/api/holdings/' + id + '/events', {
        type: 'valuation', occurredOn, amount,
      })).statusCode).toBe(201);
    };
    await mark('2026-05-08', '1060.50');
    expect(await summary()).toMatchObject({
      cumulativeGainCents: 6050, dailyGainCents: null, dailyReturnPct: null,
    });
    await mark('2026-05-07', '1050');
    expect(await summary()).toMatchObject({
      cumulativeGainCents: 6050, dailyGainCents: 1050, dailyReturnPct: 1,
    });
    clock.now = new Date('2026-05-09T12:30:00Z');
    expect(await summary()).toMatchObject({
      dailyGainCents: null, dailyReturnPct: null, lastValuationOn: '2026-05-08',
    });
    await mark('2026-05-09', '1060.50');
    expect(await summary()).toMatchObject({
      dailyGainCents: 0, dailyReturnPct: 0,
    });
  });

  it('skips manual bank products in custom, scheduled, and single-holding sync', async () => {
    const { admin, create, detail, calls, app } = await household();
    const id = await create({ type: 'bank_wealth', symbol: '000001', exchange: 'Legacy-X' });
    const before = await detail(id);
    expect((await save(admin, { ...enabled, chinaEnabled: true })).statusCode).toBe(200);
    expect((await detail(id)).holding.market).toMatchObject({
      mode: 'manual', provider: null, autoSync: false, quoteDate: null,
    });
    await app.market.runScheduled();
    expect((await admin.post(sync, {})).json()).toEqual({ items: [] });
    expect((await admin.post(sync, { holdingId: id })).json()).toEqual({ items: [] });
    expect(calls).toHaveLength(0);
    expect((await detail(id)).events).toEqual(before.events);
  });

  it('supports gold with units through an explicitly configured custom feed', async () => {
    const { admin, create, detail, calls } = await household();
    const symbol = 'GOLD-G';
    const exchange = '';
    const draft = { type: 'gold', symbol };
    const id = await create({ ...draft, exchange });
    const manual = await create({ ...draft, initialQuantity: undefined });
    expect((await save(admin, { ...enabled, chinaEnabled: true })).statusCode).toBe(200);
    expect((await detail(manual)).holding.market.mode).toBe('missing_units');
    expect((await detail(id)).holding.market).toMatchObject({ mode: 'ready', provider: 'custom' });
    expect((await admin.post(sync, {})).json().items).toMatchObject([{ holdingId: id, status: 'updated' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin + calls[0]!.url.pathname).toBe(endpoint);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      symbol, exchange, currency: 'CNY', date: '2026-05-08',
    });
    expect((await detail(id)).summary).toMatchObject({
      currentMarketCents: 110000, dailyGainCents: 5000, cumulativeGainCents: 10000,
    });
    expect((await detail(manual)).summary.currentMarketCents).toBe(100000);
  });

  it('distinguishes a Shenzhen stock and a mutual fund with identical numeric symbols', async () => {
    const { admin, create, detail, calls, scenario } = await household();
    const stock = await create({ type: 'stock', symbol: '000001' });
    const fund = await create({ type: 'fund', symbol: '000001' });
    await save(admin, { ...enabled, chinaEnabled: true, globalProvider: 'off' });
    scenario.respond = async (url) => url.hostname === 'fund.eastmoney.com'
      ? new Response('var fS_code="000001";var fS_name="基金";var Data_netWorthTrend=' +
        JSON.stringify([{ x: Date.parse('2026-05-08T00:00:00+08:00'), y: 1.09 }]) + ';')
      : Response.json({ data: { code: '000001', market: 0, klines: ['2026-05-08,10.32,10.40'] } });
    await admin.post(sync, {});
    await admin.post(sync, {});
    expect(calls).toHaveLength(2);
    expect((await detail(stock)).summary.currentMarketCents).toBe(104000);
    expect((await detail(fund)).summary.currentMarketCents).toBe(10900);
  });

  it('coalesces symbols, uses historical units, protects manual values, and keeps cached prices on failure', async () => {
    const { admin, create, detail, clock, scenario, calls } = await household();
    const first = await create();
    const second = await create({ initialQuantity: '200' });
    const manual = await create({ symbol: '' });
    const missing = await create({ initialQuantity: undefined });
    const settled = await create();
    await admin.post('/api/holdings/' + settled + '/events', { funding: 'historical', type: 'redeem_all', amount: '1000' });
    await admin.post('/api/holdings/' + first + '/events', { funding: 'historical', type: 'buy_more', amount: '200', quantity: '20' });
    await admin.post('/api/holdings/' + second + '/events', { type: 'valuation', amount: '2001' });
    expect((await save(admin, enabled)).statusCode).toBe(200);
    expect((await detail(manual)).holding.market.mode).toBe('manual');
    expect((await detail(missing)).holding.market.mode).toBe('missing_units');
    const run = (await admin.post(sync, {})).json();
    expect(run.items).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({
      symbol: 'TEST', exchange: '', currency: 'CNY', date: '2026-05-08',
    });
    const after = await detail(first);
    expect(after.holding.market).toMatchObject({ provider: 'custom', quoteDate: '2026-05-08', error: null });
    expect(after.summary).toMatchObject({ currentMarketCents: 132000, dailyGainCents: 7000, quantity: '120' });
    expect(after.events[0]).toMatchObject({ provider: 'custom', unitPrice: '11.00' });
    expect((await detail(second)).summary.currentMarketCents).toBe(200100);
    expect((await detail(second)).holding.market).toMatchObject({ quoteDate: '2026-05-08', quoteApplied: false });
    const again = (await admin.post(sync, { holdingId: first })).json();
    expect(again.items[0]).toMatchObject({ status: 'unchanged', cached: true });
    expect((await detail(first)).events).toEqual(after.events);
    expect(calls).toHaveLength(1);
    clock.now = new Date('2026-05-08T13:00:00Z');
    scenario.respond = async () => new Response('error', { status: 503 });
    const failed = await admin.post(sync, { holdingId: first });
    expect(failed.json().items[0].error).toBe('unavailable');
    const state = await detail(first);
    expect(state.events).toEqual(after.events);
    expect(state.holding.market).toMatchObject({
      error: 'unavailable', lastSuccessAt: '2026-05-08T12:30:00.000Z', quoteDate: '2026-05-08',
    });
    const mark = state.events[0];
    await admin.patch('/api/holdings/' + first + '/events/' + mark.id, { amount: '1299', version: mark.version });
    expect((await detail(first)).events[0]).toMatchObject({ provider: null, amountCents: 129900 });
  });

  it('runs initial and daily checks in household time, skips manual-only accounts and supports opt-out', async () => {
    const { admin, create, detail, app, calls, clock, scenario } = await household();
    const holdingId = await create({ type: 'fund', symbol: '000001' });
    const input = { ...enabled, globalProvider: 'off', chinaEnabled: true };
    await save(admin, input);
    scenario.respond = async () => new Response('var fS_code="000001";var fS_name="基金";var Data_netWorthTrend=' +
      JSON.stringify([{ x: Date.parse('2026-05-07T00:00:00+08:00'), y: 10.12 }]) + ';');
    await Promise.all([app.market.runScheduled(), app.market.runScheduled()]);
    expect((await detail(holdingId)).summary).toMatchObject({ currentMarketCents: 101200, dailyGainCents: null });
    expect(calls[0]?.url.hostname).toBe('fund.eastmoney.com');
    await app.market.runScheduled();
    expect(calls).toHaveLength(1);
    clock.now = new Date('2026-05-08T13:00:00Z');
    await app.market.runScheduled();
    expect(calls).toHaveLength(2);
    expect((await detail(holdingId)).events).toHaveLength(2);
    await save(admin, { ...input, version: 1, autoSync: false });
    clock.now = new Date('2026-05-09T13:00:00Z');
    await app.market.runScheduled();
    expect(calls).toHaveLength(2);
    await admin.post(sync, {});
    expect(calls).toHaveLength(3);
  });

  it('catches up after a missed evening without rerunning a completed slot', async () => {
    const { admin, create, app, calls, clock } = await household();
    await create();
    await save(admin, enabled);
    await app.market.runScheduled();
    expect(calls).toHaveLength(1);
    // Last check was 20:30 in Shanghai. Restart at 08:30 the next morning.
    clock.now = new Date('2026-05-09T00:30:00Z');
    await app.market.runScheduled();
    expect(calls).toHaveLength(2);
    clock.now = new Date('2026-05-09T02:30:00Z');
    await app.market.runScheduled();
    expect(calls).toHaveLength(2);
  });

  it('gives unserved instruments priority when the previous minute exhausted the budget', async () => {
    const { admin, create, app, calls, clock, scenario } = await household();
    for (let i = 0; i < 11; i++) await create({ type: 'fund', symbol: String(100000 + i) });
    scenario.respond = async (url) => {
      const symbol = url.pathname.split('/').at(-1)!.slice(0, 6);
      return new Response('var fS_code="' + symbol + '";var fS_name="基金";var Data_netWorthTrend=' +
        JSON.stringify([{ x: Date.parse('2026-05-08T00:00:00+08:00'), y: 1.09 }]) + ';');
    };
    await save(admin, { ...enabled, globalProvider: 'off', chinaEnabled: true });
    await app.market.runScheduled();
    expect(calls).toHaveLength(10);
    const previous = new Set(calls.map(({ url }) => url.href));
    clock.now = new Date('2026-05-08T13:00:00Z');
    await app.market.runScheduled();
    expect(previous.has(calls[10]!.url.href)).toBe(false);
    expect(new Set(calls.map(({ url }) => url.href)).size).toBe(11);
  });

  it('rejects stale, mismatched and unsafe quotes without producing a partial ledger update', async () => {
    const { admin, create, scenario, detail } = await household();
    const holdingId = await create();
    await save(admin, enabled);
    const base = { symbol: 'TEST', exchange: '', date: '2026-05-08', currency: 'CNY', kind: 'nav', unitPrice: '1' };
    for (const [override, error] of [
      [{ currency: 'EUR' }, 'currency'], [{ date: '2026-04-20' }, 'stale'],
      [{ kind: 'estimate' }, 'invalid_data'], [{ unitPrice: '99999999999' }, 'invalid_data'],
    ] as const) {
      scenario.respond = async () => Response.json([{ ...base, date: '2026-05-07' }, { ...base, ...override }]
        .filter((row) => error !== 'stale' || row.date === '2026-04-20'));
      const result = await admin.post(sync, { holdingId });
      expect(result.json().items[0].error).toBe(error);
      expect((await detail(holdingId)).events).toHaveLength(1);
    }
  });

  it('refreshes corrected symbols in place and never re-creates deleted price events', async () => {
    const { admin, create, detail, scenario } = await household();
    const holdingId = await create();
    await save(admin, enabled);
    await admin.post(sync, {});
    const before = await detail(holdingId);
    const base = '/api/holdings/' + holdingId;
    const patch = await admin.patch(base, { version: before.holding.version, symbol: 'ABC' });
    expect(patch.statusCode).toBe(200);
    scenario.respond = async (url) => Response.json({
      ...Object.fromEntries(url.searchParams), unitPrice: '15.50', kind: 'close',
    });
    expect((await admin.post(sync, {})).json().items[0].status).toBe('updated');
    const updated = await detail(holdingId);
    expect(updated.events[0]).toMatchObject({ id: before.events[0].id, amountCents: 155000, provider: 'custom' });
    expect(updated.holding.version).toBeGreaterThan(before.holding.version);
    await admin.delete(base + '/events/' + updated.events[0].id);
    await admin.post(sync, {});
    expect((await detail(holdingId)).events).toHaveLength(before.events.length - 1);
  });

  it('does not recycle a custom endpoint credential or cache after the host changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-market-'));
    dirs.push(dir);
    const path = join(dir, 'local.db');
    const { app } = await fixture(path);
    const { admin, institutions, adminAccountId } = await setupLedger(app);
    const holding = await admin.post('/api/holdings', {
      name: 'Sample', institutionId: institutions[0]!.id, funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '100',
      symbol: 'ABC', initialQuantity: '10', type: 'stock', firstBoughtOn: '2026-05-01',
    });
    await save(admin, { ...enabled, keys: { custom: 'test-secret' } });
    const payload = { holdingId: holding.json().holding.id };
    expect((await admin.post(sync, payload)).json().items[0].status).toBe('updated');
    await apps.pop()!.close();
    const next = await fixture(path, 'https://different.example.org');
    const again = createSessionClient(next.app, admin.cookieHeader);
    expect((await again.post(sync, payload)).json().items[0].error).toBe('invalid_key');
    expect(next.calls).toHaveLength(0);
    expect((await save(again, { ...enabled, version: 1, keys: { custom: null } })).statusCode).toBe(200);
    await again.post(sync, payload);
    expect(next.calls[0]?.url.hostname).toBe('different.example.org');
    expect(next.calls[0]?.headers.has('authorization')).toBe(false);
  });

  it('does not post a stale response after a concurrent edit or settings change', async () => {
    const { admin, create, scenario, detail } = await household();
    const holdingId = await create();
    await save(admin, enabled);
    const original = scenario.respond;
    scenario.respond = async (url) => {
      const { holding } = await detail(holdingId);
      await admin.patch('/api/holdings/' + holdingId, { version: holding.version, symbol: 'CHANGED' });
      return original(url);
    };
    const run = () => admin.post(sync, { holdingId });
    expect((await run()).json().items[0].error).toBe('conflict');
    expect((await detail(holdingId)).events).toHaveLength(1);
    scenario.respond = async (url) => {
      await save(admin, { ...enabled, version: 1, globalProvider: 'off' });
      return original(url);
    };
    expect((await run()).json().items[0].error).toBe('conflict');
    expect((await detail(holdingId)).events).toHaveLength(1);
  });
});
