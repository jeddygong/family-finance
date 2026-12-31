import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { previewChinaWealth, ProviderError } from '@family-finance/market';
import { createTestApp } from './helpers/create-test-app';
import { createSessionClient, setupLedger } from './helpers/api-client';
import { MarketPreferences } from '../src/modules/market/settings';

vi.mock('@family-finance/market', async (load) => ({
  ...await load<typeof import('@family-finance/market')>(),
  previewChinaWealth: vi.fn(),
}));

const apps: FastifyInstance[] = [];
const holdings = '/api/holdings';
const preview = '/api/market/bank-preview';
const sync = '/api/market/sync';
const probe = '/api/market/test';
const reg = 'Z7001626000529';
const salesCode = '133064A';
const icbcCode = '23GS8689';
const config = Buffer.from('0123456789abcdef').toString('base64');
const success = { ok: true as const, name: 'Registry', prodRegCode: reg, subShareCodes: ['OTHER', salesCode] };
const fx = '<Cube><Cube time="2026-05-08"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.2"/></Cube>' +
  '<Cube time="2026-05-05"><Cube currency="USD" rate="1"/><Cube currency="CNY" rate="7.1"/></Cube></Cube>';
async function fixture(usd = false, databasePath = ':memory:') {
  const clock = { now: new Date('2026-05-08T13:15:00Z') };
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    const path = String(url);
    if (path.includes('ecb.europa.eu')) return new Response(fx);
    if (path.endsWith('/productList')) return Response.json({ code: 0, data: { list: [
      { prodId: icbcCode, prodName: 'Other product', currency: 'USD', saleTarget: '7' },
    ] } });
    if (path.endsWith('/getNetValueList')) return Response.json({ code: 0, data: { list: [
      { prodId: icbcCode, currency: 'USD', tableType: '4', workDate: '2026-05-08', value: '1.02' },
    ] } });
    if (path.endsWith('/getAllReports')) return Response.json({ code: 0, data: { durationReport: [] } });
    if (path.endsWith('/getRegisterOrgInfoList')) return Response.json({ code: 0, data: [] });
    if (path.includes('getproductbyprdcode')) return Response.json({ returnCode: 'SUC0000', body: [{
      prdCode: salesCode, prdName: 'Bank product', currency: usd ? '美元' : '人民币', comNam: 'Issuer', risk: 'R2',
      style: 'Fixed income', isSA: '1', funCod: salesCode, saaCod: 'D07', regCode: reg,
    }] });
    if (path.includes('getSAValueByPage')) return Response.json({ returnCode: 'SUC0000', body: { data: [
      { zripInn: salesCode, znavDat: '20260508', znavVal: '1.03' },
      { zripInn: salesCode, znavDat: '20260505', znavVal: '1.01' },
    ] } });
    throw new Error('Unexpected request');
  });
  const app = await createTestApp({
    now: () => clock.now,
    env: { DATABASE_PATH: databasePath, MARKET_CMB_AUTH_SN: config, MARKET_CHINAWEALTH_SIGN_KEY: 'test' },
    marketFetch: fetcher,
  });
  apps.push(app);
  const { admin, member, institutions, adminAccountId } = await setupLedger(app, { currency: 'CNY', institutionPreset: 'CN' });
  const id = (name: string) => institutions.find(t => t.name === name)!.id;
  const request = { institutionId: id('招商银行'), salesCode };
  const icbc = { institutionId: id('工商银行'), salesCode: icbcCode };
  const draft = {
    ...request, firstBoughtOn: '2026-05-01', funding: 'historical', defaultAccountId: adminAccountId, name: 'Local name',
    type: 'bank_wealth', initialAmount: '100', initialQuantity: '100', bankProvider: 'cmb',
  };
  const save = async (version: number, enabled: boolean, registry = false) => {
    const response = await admin.request({ method: 'PUT', url: '/api/market/settings', payload: {
      version, globalProvider: 'off', chinaEnabled: false, bankEnabled: enabled, chinaWealthEnabled: registry, autoSync: true,
    } });
    expect(response.statusCode).toBe(200);
  };
  const add = async (patch: object = {}) => {
    const res = await admin.post(holdings, { ...draft, ...patch });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().holding.id as string;
  };
  const detail = async (holdingId: string) => (await admin.get(holdings + '/' + holdingId)).json();
  return { app, clock, admin, member, id, save, fetcher, request, icbc, draft, add, detail };
}

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
  vi.resetAllMocks();
});

describe('bank sales code previews and linked holdings', () => {
  it('tests the chosen bank without issuing holding references, fetching FX or contacting the registry', async () => {
    const { app, admin, save, fetcher, add, detail } = await fixture();
    const lookup = '/api/market/china-lookup';
    await save(0, true, true);
    const input = { provider: 'banks', bank: 'cmb', salesCode: ' 133064a ' };
    const result = await admin.post(lookup, input);
    expect(result.json()).toEqual({ ok: true, kind: 'bank', product: {
      ok: true, bank: 'cmb', salesCode, name: 'Bank product', issuer: 'Issuer', risk: 'R2', style: 'Fixed income',
      prodRegCode: reg, currency: 'CNY', date: '2026-05-08', unitPrice: '1.03', subShareCodes: [],
    } });
    expect(result.body).not.toContain(config);
    expect((await detail(await add())).holding.bankProduct).toBeNull();
    fetcher.mockResolvedValueOnce(new Response('', { status: 429 }));
    expect((await admin.post(lookup, input)).json()).toEqual({ ok: false, error: 'restricted' });
    expect((await admin.post(lookup, input)).json()).toEqual({ ok: false, error: 'restricted' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const other = await admin.post(lookup, { provider: 'banks', bank: 'icbc', salesCode: icbcCode });
    expect(other.json()).toMatchObject({ ok: true, kind: 'bank', product: {
      bank: 'icbc', salesCode: icbcCode, currency: 'USD', date: '2026-05-08', unitPrice: '1.02',
    } });
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('ecb.europa.eu'))).toBe(false);
    expect(previewChinaWealth).not.toHaveBeenCalled();
    expect((await admin.get('/api/market/settings')).json().quotas.banks.used).toBe(3);
    expect(app.dbClient.sqlite.prepare('SELECT * FROM market_cache').all()).toHaveLength(0);
  });

  it('persists the verified product across restarts and lists it even when both providers are off', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'family-finance-bank-'));
    try {
      const databasePath = join(dir, 'ledger.db');
      const { admin, request, save, add, clock, fetcher } = await fixture(false, databasePath);
      await save(0, true, true);
      vi.mocked(previewChinaWealth).mockResolvedValue(success);
      const { previewId } = (await admin.post(preview, request)).json();
      expect(previewId).toBeTruthy();
      const id = await add({ bankPreviewId: previewId, initialUnitPrice: '1.25', initialValuationOn: '2026-05-08' });
      await save(1, false);
      expect(fetcher).toHaveBeenCalledTimes(2);
      await apps.pop()!.close();
      fetcher.mockClear();
      const restarted = await createTestApp({
        env: { DATABASE_PATH: databasePath }, now: () => clock.now, marketFetch: fetcher,
      });
      apps.push(restarted);
      const client = createSessionClient(restarted, admin.cookieHeader);
      const expected = {
        ok: true, bank: 'cmb', salesCode, prodRegCode: reg, name: 'Bank product', issuer: 'Issuer', currency: 'CNY',
        risk: 'R2', style: 'Fixed income', subShareCodes: success.subShareCodes, subShareCode: salesCode,
        unitPrice: '1.03', date: '2026-05-08',
      };
      const item = (await client.get(holdings)).json().groups[0].items[0];
      expect(item.bankProduct).toEqual(expected);
      expect(item).toMatchObject({ name: 'Local name', symbol: '', chinaWealthRegCode: '', summary: { currentMarketCents: 12500 } });
      const url = holdings + '/' + id;
      expect((await client.patch(url, { name: 'Alias', version: 1 })).statusCode).toBe(200);
      expect((await client.get(url)).json().holding.bankProduct).toEqual(expected);
      expect(fetcher).not.toHaveBeenCalled();
      expect(previewChinaWealth).toHaveBeenCalledTimes(1);
    } finally {
      while (apps.length) await apps.pop()!.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('saves a lookup when editing a legacy holding and never transfers it to another product', async () => {
    const { app, admin, request, save, add, detail, draft } = await fixture();
    const id = await add({ bankProvider: null, initialQuantity: undefined });
    expect((await detail(id)).holding.bankProduct).toBeNull();
    await save(0, true, true);
    vi.mocked(previewChinaWealth).mockResolvedValue(success);
    const { previewId } = (await admin.post(preview, request)).json();
    const link = { bankProvider: 'cmb', salesCode, bankPreviewId: previewId };
    const url = holdings + '/' + id;
    expect((await admin.patch(url, { ...link, version: 1 })).statusCode).toBe(200);
    const edited = (await detail(id)).holding;
    expect(edited.bankProduct).toMatchObject({ name: 'Bank product', subShareCodes: success.subShareCodes, unitPrice: '1.03' });
    expect(edited.market.mode).toBe('missing_units');
    await save(1, true, false);
    const partial = (await admin.post(preview, request)).json();
    expect(partial.subShareCodes).toEqual([]);
    expect((await admin.patch(url, { bankPreviewId: partial.previewId, version: 2 })).statusCode).toBe(200);
    expect((await detail(id)).holding.bankProduct).toEqual(edited.bankProduct);
    expect((await admin.patch(url, { ...link, salesCode: 'DIFFERENT', version: 3 })).statusCode).toBe(400);
    app.market.quotes.bankPreviews.clear();
    expect((await admin.post(holdings, { ...draft, ...link })).statusCode).toBe(400);
    expect((await detail(id)).holding.bankProduct).toEqual(edited.bankProduct);
    expect((await admin.patch(url, { salesCode: 'DIFFERENT', bankProvider: null, version: 3 })).statusCode).toBe(200);
    expect((await detail(id)).holding.bankProduct).toBeNull();
  });

  it('isolates a CMB preview rate limit from ICBC previews, probes and scheduled updates', async () => {
    const { app, clock, admin, save, fetcher, request, icbc, add, detail } = await fixture();
    await save(0, true);
    const cmbHolding = await add();
    const icbcHolding = await add({ ...icbc, bankProvider: 'icbc', currency: 'USD', initialAmountCurrency: 'CNY' });
    fetcher.mockResolvedValueOnce(new Response('', { status: 429 }));
    expect((await admin.post(preview, request)).json()).toEqual({ ok: false, error: 'restricted' });
    expect((await admin.post(preview, { ...request, salesCode: 'OTHER' })).json()).toMatchObject({ error: 'restricted' });
    expect((await admin.post(sync, { holdingId: cmbHolding })).json()).toEqual({ items: [] });
    expect((await detail(cmbHolding)).holding.market.pausedUntil).toBe('2026-05-08T14:15:00.000Z');
    expect((await detail(icbcHolding)).holding.market.pausedUntil).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await admin.post(preview, icbc)).json()).toMatchObject({ ok: true, unitPrice: '1.02' });
    expect((await admin.post(probe, { provider: 'banks' })).json()).toMatchObject({ ok: true, symbol: icbcCode });
    await app.market.runScheduled();
    expect((await detail(icbcHolding)).holding.market.quoteDate).toBe('2026-05-08');
    expect((await detail(cmbHolding)).holding.market.lastAttemptAt).toBeNull();
    expect((await admin.get('/api/market/settings')).json().quotas.banks.used).toBe(4);
    clock.now = new Date('2026-05-08T14:15:00Z');
    expect((await admin.post(sync, { holdingId: cmbHolding })).json().items).toMatchObject([{ status: 'updated' }]);
    expect((await detail(cmbHolding)).holding.market.pausedUntil).toBeUndefined();
  });

  it('restores a restricted ICBC sync without blocking CMB or charging for skipped requests', async () => {
    const { app, admin, save, fetcher, request, icbc, add } = await fixture();
    await save(0, true);
    const holdingId = await add({ ...icbc, bankProvider: 'icbc', currency: 'USD', initialAmountCurrency: 'CNY' });
    fetcher.mockResolvedValueOnce(new Response('', { status: 403 }));
    expect((await admin.post(sync, { holdingId })).json().items).toMatchObject([{ status: 'failed', error: 'restricted' }]);
    expect((await admin.post(probe, { provider: 'banks' })).json()).toEqual({ ok: false, error: 'restricted' });
    expect((await admin.post(preview, icbc)).json()).toMatchObject({ error: 'restricted' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await admin.post(preview, request)).json()).toMatchObject({ ok: true, unitPrice: '1.03' });
    expect((await admin.get('/api/market/settings')).json().quotas.banks.used).toBe(2);
    const restored = new MarketPreferences(app.dbClient);
    expect(restored.pausedUntil('banks', 'icbc', app.now())).toBe('2026-05-08T14:15:00.000Z');
    expect(restored.pausedUntil('banks', 'cmb', app.now())).toBeUndefined();
  });

  it('keeps the rolling local bank quota shared without triggering an hour-long remote pause', async () => {
    const { admin, clock, save, fetcher, request } = await fixture();
    await save(0, true);
    const { perMinute } = (await admin.get('/api/market/settings')).json().quotas.banks;
    for (let i = 0; i < perMinute; i++) {
      expect((await admin.post(probe, { provider: 'banks' })).json().ok).toBe(true);
    }
    fetcher.mockClear();
    expect((await admin.post(preview, request)).json()).toEqual({ ok: false, error: 'quota' });
    expect(fetcher).not.toHaveBeenCalled();
    clock.now = new Date('2026-05-08T13:16:00Z');
    expect((await admin.post(preview, request)).json()).toMatchObject({ ok: true, bank: 'cmb' });
  });

  it('requires authentication, exact institutions and minimal input, and keeps sales-code searches separate from the registry', async () => {
    const { app, member, id, save, fetcher, request } = await fixture();
    expect((await createSessionClient(app).post(preview, request)).statusCode).toBe(401);
    expect((await member.post(preview, request)).json()).toMatchObject({ error: 'disabled' });
    await save(0, true);
    for (const payload of [{ ...request, salesCode: '../' }, { ...request, amount: 10 }, { ...request, salesCode: '' }]) {
      expect((await member.post(preview, payload)).statusCode).toBe(400);
    }
    for (const institutionId of ['nonexistent', id('支付宝')]) {
      expect((await member.post(preview, { ...request, institutionId })).json()).toMatchObject({ ok: false });
    }
    expect(fetcher).not.toHaveBeenCalled();
    const res = await member.post(preview, { ...request, salesCode: ' 133064a ' });
    expect(res.json()).toMatchObject({
      ok: true, bank: 'cmb', salesCode, prodRegCode: reg, name: 'Bank product', issuer: 'Issuer', currency: 'CNY',
      risk: 'R2', style: 'Fixed income', subShareCodes: [], date: '2026-05-08', unitPrice: '1.03',
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).not.toContain(config);
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain(request.institutionId);
    await member.post(preview, request);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(previewChinaWealth).not.toHaveBeenCalled();
    await save(1, false);
    expect((await member.post(preview, request)).json()).toMatchObject({ error: 'disabled' });
  });

  it('keeps bank NAV when the registry is unavailable, retries transient failure and verifies all classes when available', async () => {
    const { admin, request, save, fetcher } = await fixture();
    await save(0, true, true);
    vi.mocked(previewChinaWealth).mockRejectedValueOnce(new ProviderError('unavailable'))
      .mockRejectedValueOnce(new ProviderError('unavailable')).mockResolvedValue(success);
    expect((await admin.post(preview, request)).json()).toMatchObject({
      ok: true, unitPrice: '1.03', shareLookupFailed: true, subShareCodes: [],
    });
    const retried = (await admin.post(preview, request)).json();
    expect(retried).toMatchObject({
      ok: true, subShareCode: salesCode, subShareCodes: success.subShareCodes, unitPrice: '1.03',
    });
    expect(retried.shareLookupFailed).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2); // One product request, one NAV request.
    expect(previewChinaWealth).toHaveBeenCalledTimes(3);
  });

  it('requires sales codes for supported bank products, preserves legacy data and validates edits against the institution', async () => {
    const { app, draft, save, add, detail, admin, id, fetcher } = await fixture();
    const legacy = await add({ salesCode: '', bankProvider: null });
    const unlinked = await add({ bankProvider: null });
    expect((await admin.post(holdings, draft)).statusCode).toBe(400);
    await save(0, true);
    for (const patch of [{ salesCode: '', bankProvider: null }, { bankProvider: 'icbc' }, { chinaWealthRegCode: reg, symbol: salesCode },
      { type: 'fund' }, { symbol: salesCode }, { institutionId: id('支付宝') }]) {
      expect((await admin.post(holdings, { ...draft, ...patch })).statusCode).toBe(400);
    }
    expect((await admin.patch(holdings + '/' + legacy, { note: 'changed', version: 1 })).statusCode).toBe(200);
    await app.market.runScheduled();
    expect(fetcher).not.toHaveBeenCalled();
    expect((await detail(unlinked)).holding.market.mode).toBe('manual');
    const url = holdings + '/' + legacy;
    expect((await admin.patch(url, { salesCode, bankProvider: 'cmb', version: 2 })).statusCode).toBe(200);
    expect((await detail(legacy)).holding.market.provider).toBe('banks');
    expect((await admin.patch(url, { institutionId: id('工商银行'), salesCode, bankProvider: 'cmb', version: 3 })).statusCode).toBe(400);
    expect((await admin.patch(url, { salesCode: '', bankProvider: null, version: 3 })).statusCode).toBe(400);
    await save(1, false);
    expect((await detail(legacy)).holding.market.mode).toBe('off');
    expect((await admin.patch(url, { note: 'changed again', version: 3 })).statusCode).toBe(200);
    expect((await detail(legacy)).holding.bankProvider).toBe('cmb');
  });

  it('uses publication dates, shares a refresh, and protects manually entered NAVs', async () => {
    const { app, save, add, detail, fetcher } = await fixture();
    await save(0, true);
    const h = await add();
    const m = await add({ initialUnitPrice: '1.25', initialValuationOn: '2026-05-08' });
    const missing = await add({ initialQuantity: undefined });
    await app.market.runScheduled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((await detail(h)).summary).toMatchObject({
      currentMarketCents: 10300, dailyGainCents: 200, latestGain: { kind: 'daily', basis: 'disclosure' },
    });
    expect((await detail(m)).summary.currentMarketCents).toBe(12500);
    expect((await detail(missing)).holding.market.mode).toBe('missing_units');
  });

  it('applies each USD NAV using the corresponding historical rate', async () => {
    const { app, admin, request, save, add, detail } = await fixture(true);
    await save(0, true);
    expect((await admin.post(preview, request)).json()).toMatchObject({ currency: 'USD', usdCnyRate: '7.200000' });
    const h = await add({ type: 'usd_wealth', currency: 'USD', initialAmountCurrency: 'CNY', initialAmount: '700' });
    const { holding } = await detail(h);
    expect(holding.bankProduct).toMatchObject({ currency: 'USD', unitPrice: '1.03' });
    expect(holding.bankProduct).not.toHaveProperty('usdCnyRate');
    await app.market.runScheduled();
    const { events, summary } = await detail(h);
    expect(summary.currentMarketCents).toBe(74160);
    expect(events[0]).toMatchObject({ unitPrice: '1.03', usdCnyRate: '7.200000', provider: 'banks' });
    expect(events[1]).toMatchObject({ unitPrice: '1.01', usdCnyRate: '7.100000' });
  });
});
