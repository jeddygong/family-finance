import type { BankProductSnapshot } from '@family-finance/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setupLedger } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const apps: FastifyInstance[] = [];
const salesCode = '23GS8689';
const product: BankProductSnapshot = {
  ok: true, bank: 'icbc', salesCode, name: 'Registered product name', currency: 'CNY',
  prodRegCode: 'Z7001626000529', issuer: 'Issuer', risk: 'R2', style: 'Fixed income',
  subShareCodes: ['OTHER', salesCode], subShareCode: salesCode, date: '2026-05-05', unitPrice: '1.01',
};

async function fixture() {
  const now = new Date('2026-05-08T13:15:00Z');
  const nav = { workDate: '2026-05-08', value: '1.0300' };
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (String(url).endsWith('/getAllReports')) return Response.json({ code: 0, data: { durationReport: [] } });
    if (String(url).endsWith('/getRegisterOrgInfoList')) return Response.json({ code: 0, data: [] });
    if (String(url).endsWith('/productList')) return Response.json({ code: 0, data: { list: [
      { prodId: salesCode, prodName: 'Bank label', currency: 'CNY', saleTarget: '7' },
    ] } });
    if (String(url).endsWith('/getNetValueList')) return Response.json({ code: 0, data: { list: [
      { prodId: salesCode, currency: 'CNY', tableType: '4', ...nav },
    ] } });
    throw new Error('Unexpected request');
  });
  const app = await createTestApp({ now: () => now, marketFetch: fetcher });
  apps.push(app);
  const { admin, family, institutions, adminAccountId } = await setupLedger(app, { currency: 'CNY', institutionPreset: 'CN' });
  const institutionId = institutions.find(row => row.name === '工商银行')!.id;
  const settings = await admin.request({ method: 'PUT', url: '/api/market/settings', payload: {
    version: 0, globalProvider: 'off', chinaEnabled: false, bankEnabled: true, chinaWealthEnabled: false, autoSync: true,
  } });
  expect(settings.statusCode).toBe(200);
  const add = async (snapshot?: BankProductSnapshot, patch: object = {}) => {
    const bankPreviewId = snapshot && app.market.quotes.bankPreviews.remember(family.id, institutionId, snapshot, now).previewId;
    const res = await admin.post('/api/holdings', {
      institutionId, salesCode, bankProvider: 'icbc', bankPreviewId, name: 'Local name', type: 'bank_wealth',
      firstBoughtOn: '2026-05-01', funding: 'historical', defaultAccountId: adminAccountId,
      initialAmount: '100', initialQuantity: '100', ...patch,
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().holding.id as string;
  };
  const detail = async (id: string) => (await admin.get('/api/holdings/' + id)).json();
  const sync = async (holdingId: string) => (await admin.post('/api/market/sync', { holdingId })).json().items[0];
  const preview = async () => (await admin.post('/api/market/bank-preview', { institutionId, salesCode })).json();
  return { app, admin, fetcher, nav, now, preview, add, detail, sync };
}

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

describe('bank product snapshots on quote sync', () => {
  it('keeps a same-day correction on a cached preview and on save from an already open editor', async () => {
    const { add, admin, detail, preview, sync, nav, now, fetcher } = await fixture();
    const first = await preview();
    expect(first).toMatchObject({ unitPrice: '1.0300', date: nav.workDate });
    const id = await add(undefined, { bankPreviewId: first.previewId });
    now.setMinutes(now.getMinutes() + 1);
    nav.value = '1.05';
    expect(await sync(id)).toMatchObject({ status: 'updated' });
    const { holding } = await detail(id);
    expect(holding.bankProduct.unitPrice).toBe('1.05');
    fetcher.mockClear();
    const edit = await admin.patch('/api/holdings/' + id, {
      bankPreviewId: first.previewId, note: 'edited', version: holding.version,
    });
    expect(edit.statusCode).toBe(200);
    expect((await detail(id)).holding.bankProduct.unitPrice).toBe('1.05');
    expect(await preview()).toMatchObject({ unitPrice: '1.05', date: nav.workDate });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps both open forms valid when different previews converge on one published NAV', async () => {
    const { admin, add, detail, preview, sync, nav, now } = await fixture();
    nav.workDate = '2026-05-07';
    const first = await preview();
    const id = await add(undefined, { bankPreviewId: first.previewId });
    now.setMinutes(now.getMinutes() + 16);
    nav.workDate = '2026-05-08';
    nav.value = '1.04';
    const second = await preview();
    expect(first.previewId).not.toBe(second.previewId);
    nav.value = '1.05';
    expect(await sync(id)).toMatchObject({ status: 'updated' });
    expect(await preview()).toMatchObject({ unitPrice: '1.05', date: nav.workDate });
    const url = '/api/holdings/' + id;
    for (const bankPreviewId of [first.previewId, second.previewId]) {
      const { version } = (await detail(id)).holding;
      expect((await admin.patch(url, { version, bankPreviewId })).statusCode).toBe(200);
      expect((await detail(id)).holding.bankProduct.unitPrice).toBe('1.05');
    }
  });

  it('shares one lookup, preserves verified metadata and records the published NAV separately from manual marks', async () => {
    const { app, fetcher, add, detail, sync } = await fixture();
    const legacy = await add(undefined, { initialUnitPrice: '1.25', initialValuationOn: '2026-05-08' });
    const linked = await add(product);
    await app.market.runScheduled();
    const latest = { date: '2026-05-08', unitPrice: '1.0300' };
    const saved = await detail(linked);
    expect(saved.holding.name).toBe('Local name');
    expect(saved.holding.bankProduct).toEqual({ ...product, ...latest });
    expect(saved.summary.currentMarketCents).toBe(10300);
    const manual = await detail(legacy);
    expect(manual.holding.bankProduct).toEqual({
      ok: true, bank: 'icbc', salesCode, name: 'Bank label', currency: 'CNY', subShareCodes: [], ...latest,
    });
    expect(manual.summary.currentMarketCents).toBe(12500);
    expect(manual.holding.version).toBe(1);
    expect(await sync(linked)).toMatchObject({ status: 'unchanged', cached: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('rejects older dates and cached prices that predate a same-day revision, then accepts a fresh correction', async () => {
    const { add, detail, sync, fetcher, nav } = await fixture();
    const newer = { ...product, date: '2026-05-08', unitPrice: '1.04' };
    const id = await add(newer);
    nav.workDate = '2026-05-07';
    expect(await sync(id)).toMatchObject({ status: 'failed', error: 'stale' });
    expect((await detail(id)).holding.bankProduct).toEqual(newer);
    nav.workDate = '2026-05-08';
    expect(await sync(id)).toMatchObject({ status: 'updated', cached: false });
    expect((await detail(id)).holding.bankProduct.unitPrice).toBe('1.0300');
    const revised = await add(newer);
    expect(await sync(revised)).toMatchObject({ status: 'failed', error: 'stale' });
    expect((await detail(revised)).holding.bankProduct).toEqual(newer);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('rolls back the snapshot if the quote cannot be applied to the holding', async () => {
    const { add, detail, sync, nav } = await fixture();
    const id = await add(product, { firstBoughtOn: '2026-05-08' });
    nav.workDate = '2026-05-07';
    expect(await sync(id)).toMatchObject({ status: 'failed', error: 'no_data' });
    expect((await detail(id)).holding.bankProduct).toEqual(product);
  });

  it('checks the quote identity even when a manual valuation protects the latest date', async () => {
    const { app, add, detail, sync } = await fixture();
    const id = await add(product, { initialUnitPrice: '1.25', initialValuationOn: '2026-05-08' });
    vi.spyOn(app.market.quotes, 'get').mockResolvedValueOnce({ cached: true, quotes: [{
      provider: 'banks', kind: 'nav', exchange: 'icbc', symbol: 'OTHER', currency: 'CNY', date: '2026-05-08', unitPrice: '1.04',
    }] });
    expect(await sync(id)).toMatchObject({ status: 'failed', error: 'invalid_data' });
    expect((await detail(id)).holding.bankProduct).toEqual(product);
  });

  it('discards a response if the owner changed the product during the request', async () => {
    const { admin, add, detail, sync, fetcher } = await fixture();
    const id = await add(product);
    const respond = fetcher.getMockImplementation()!;
    fetcher.mockImplementationOnce(async (...args) => {
      await admin.patch('/api/holdings/' + id, { version: 1, salesCode: 'NEWCODE' });
      return respond(...args);
    });
    expect(await sync(id)).toMatchObject({ status: 'failed', error: 'conflict' });
    expect((await detail(id)).holding).toMatchObject({ salesCode: 'NEWCODE', bankProduct: null, version: 2 });
  });
});
