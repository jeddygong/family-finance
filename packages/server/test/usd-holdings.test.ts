import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { setupAdminAndMember } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const holdings = '/api/holdings';

describe('USD wealth products in a CNY ledger', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  async function setup(currency: 'CNY' | 'USD' = 'CNY') {
    app = await createTestApp({ now: () => new Date('2026-05-10T04:00:00Z') });
    const { admin, adminUser, institutions, today } = await setupAdminAndMember(app, {
      currency, institutionPreset: 'CN',
    });
    const bank = await admin.post('/api/accounts', {
      ownerUserId: adminUser.id, type: 'bank', name: 'Bank', openingAmount: '10000', openedOn: '2026-04-01',
    });
    expect(bank.statusCode, bank.body).toBe(201);
    const accountId = (await admin.get('/api/accounts')).json().items[0].id;
    const account = async () => (await admin.get('/api/accounts/' + accountId)).json();
    const wealth = async () => (await admin.get('/api/accounts/wealth')).json().current;
    const draft = {
      id: randomUUID(), name: 'USD savings', type: 'usd_wealth', institutionId: institutions[0]!.id,
      firstBoughtOn: '2026-04-20', accountId, initialAmount: '100', usdCnyRate: '7.1', fee: '1',
    };
    const path = holdings + '/' + draft.id;
    const detail = async () => (await admin.get(path)).json();
    async function create(payload: object = draft) {
      const response = await admin.post(holdings, payload);
      expect(response.statusCode, response.body).toBe(201);
      return response.json();
    }
    return { admin, draft, accountId, account, wealth, path, detail, create, today };
  }

  it('rounds USD principal and fee separately, stores the original inputs and only debits the CNY total once', async () => {
    const { admin, draft, create, account, wealth, detail } = await setup();
    const request = { ...draft, initialAmount: '100.01', fee: '0.01', usdCnyRate: '7.5', initialValuation: '102.51' };
    const { events, summary } = await create(request);
    // Each line ends in half a fen. Rounding the combined debit would lose one fen.
    expect(events).toMatchObject([
      { type: 'valuation', amountCents: 76883, usdAmountCents: 10251, usdCnyRate: '7.5', accountId: null },
      { type: 'buy_initial', amountCents: 75008, usdAmountCents: 10001, feeCents: 8, usdFeeCents: 1, usdCnyRate: '7.5' },
    ]);
    expect(summary).toMatchObject({ totalBoughtCents: 75016, currentMarketCents: 76883, cumulativeGainCents: 1867 });
    expect((await detail()).events).toEqual(events);
    expect((await admin.post(holdings, request)).statusCode).toBe(200);
    // These rates produce the same rounded CNY values but are different instructions.
    expect((await admin.post(holdings, { ...request, usdCnyRate: '7.50000001' })).statusCode).toBe(409);
    expect((await admin.post(holdings, { ...request, valuationUsdCnyRate: '7.50000001' })).statusCode).toBe(409);
    expect((await account()).items).toHaveLength(1);
    expect(await wealth()).toMatchObject({ liquidCents: 924984, totalAssetsCents: 1001867 });
  });

  it('settles purchases, sales and dividends at their individual rates and restores the original cash flows on undo', async () => {
    const { admin, create, accountId, account, path, wealth } = await setup();
    await create();
    const events = path + '/events';
    async function post(entry: object) {
      const response = await admin.post(events, { accountId, ...entry });
      expect(response.statusCode, response.body).toBe(201);
      return response.json();
    }
    const add = { id: randomUUID(), type: 'buy_more', amount: '20', fee: '0.20', usdCnyRate: '7.15', accountId };
    expect((await post(add)).event).toMatchObject({ amountCents: 14300, feeCents: 143, usdFeeCents: 20 });
    expect((await admin.post(events, add)).statusCode).toBe(200);
    expect((await admin.post(events, { ...add, usdCnyRate: '7.15000001' })).statusCode).toBe(409);
    const sale = await post({ type: 'redeem_part', amount: '30', fee: '0.50', usdCnyRate: '7.2' });
    expect(sale.event).toMatchObject({ usdAmountCents: 3000, amountCents: 21600, feeCents: 360 });
    expect((await account()).account.balanceCents).toBe(935087);
    await post({ type: 'dividend', amount: '2', fee: '0.10', usdCnyRate: '7.15' });
    const close = await post({ type: 'redeem_all', amount: '95', fee: '0.25', usdCnyRate: '7.35' });
    expect(close.summary).toMatchObject({ status: 'settled', currentMarketCents: 0, cumulativeGainCents: 6086 });
    expect(await wealth()).toMatchObject({ liquidCents: 1006086, totalAssetsCents: 1006086 });
    const url = events + '/' + close.event.id;
    expect((await admin.delete(url)).statusCode).toBe(200);
    expect((await account()).account.balanceCents).toBe(936445);
    const restored = await admin.post(url + '/restore');
    expect(restored.json().event).toMatchObject({ usdCnyRate: '7.35', usdAmountCents: 9500, usdFeeCents: 25 });
    expect((await account()).account.balanceCents).toBe(1006086);
  });

  it('checks partial withdrawals against the remaining dollars and revalues only the remaining balance', async () => {
    const { admin, draft, create, path, accountId, wealth, detail } = await setup();
    await create({ ...draft, usdCnyRate: '7', fee: '0' });
    const sale = { type: 'redeem_part', amount: '90', usdCnyRate: '8', accountId };
    const result = await admin.post(path + '/events', sale);
    expect(result.statusCode, result.body).toBe(201);
    // A 720 CNY withdrawal can exceed the 700 CNY purchase without exhausting all 100 USD.
    expect(result.json().summary).toMatchObject({
      usdMarketCents: 1000, lastUsdCnyRate: '8', currentMarketCents: 8000, cumulativeGainCents: 10000,
    });
    expect(await wealth()).toMatchObject({ liquidCents: 1002000, totalAssetsCents: 1010000 });
    const excess = { ...sale, amount: '11', usdCnyRate: '5' };
    expect((await admin.post(path + '/events', excess)).statusCode).toBe(400);
    expect((await detail()).summary).toEqual(result.json().summary);
  });

  it('converts a USD daily result with the actual rates on each day', async () => {
    const { admin, today, path, create, account } = await setup();
    const { holding } = await create();
    const before = await account();
    const result = await admin.request({
      method: 'PUT', url: path + '/daily-gain',
      payload: { version: holding.version, today, previousValue: '102', previousRate: '7.10', gain: '1.25', usdCnyRate: '7.20' },
    });
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().summary).toMatchObject({ usdMarketCents: 10325, currentMarketCents: 74340, dailyGainCents: 1920 });
    expect((await account()).account).toEqual(before.account);
  });

  it('preserves omitted USD fields on edits and never reprices unrelated historical events', async () => {
    const { admin, create, path, account, detail } = await setup();
    const purchase = (await create()).events[0];
    const entry = path + '/events/' + purchase.id;
    const mark = await admin.post(path + '/events', { type: 'valuation', amount: '120', usdCnyRate: '7.35' });
    expect(mark.statusCode, mark.body).toBe(201);
    expect((await account()).account.balanceCents).toBe(928290);
    const edited = await admin.patch(entry, { version: purchase.version, amount: '110' });
    expect(edited.json().event).toMatchObject({
      usdAmountCents: 11000, usdFeeCents: 100, usdCnyRate: '7.1', amountCents: 78100, feeCents: 710,
    });
    const repriced = await admin.patch(entry, { version: edited.json().event.version, usdCnyRate: '7.2' });
    expect(repriced.json().event).toMatchObject({ amountCents: 79200, feeCents: 720, usdAmountCents: 11000 });
    expect((await account()).account.balanceCents).toBe(920080);
    expect((await detail()).events[0]).toEqual(mark.json().event);
    expect(repriced.json().summary).toMatchObject({ currentMarketCents: 88200, cumulativeGainCents: 8280 });
  });

  it('converts a backfill without debiting the default account and commits mixed currency batches atomically', async () => {
    const { admin, draft, create, path, detail, today, account, accountId } = await setup();
    const { holding } = await create({
      ...draft, firstBoughtOn: '2026-03-01', funding: 'historical', accountId: null, defaultAccountId: accountId,
      initialValuation: '100', valuationUsdCnyRate: '7.3',
    });
    expect(holding.summary).toMatchObject({
      currentMarketCents: 73000, totalBoughtCents: 71710, cumulativeGainCents: 1290,
    });
    expect((await detail()).events).toMatchObject([
      { type: 'valuation', usdCnyRate: '7.3', amountCents: 73000 },
      { type: 'buy_initial', usdCnyRate: '7.1', amountCents: 71000 },
    ]);
    const local = (await create({
      name: 'Local', type: 'bank_wealth', initialAmount: '200', funding: 'historical', defaultAccountId: accountId,
      institutionId: draft.institutionId,
    })).holding;
    const cny = { holdingId: local.id, version: local.version, amount: '230' };
    const usd = { holdingId: holding.id, version: holding.version, amount: '110' };
    const batch = (row: object) => admin.post(holdings + '/valuations', { occurredOn: today, items: [cny, row] });
    expect((await batch(usd)).statusCode).toBe(400);
    expect((await batch({ ...usd, usdCnyRate: '7.125' })).statusCode).toBe(200);
    const latest = await detail();
    expect(latest.events[0]).toMatchObject({ usdAmountCents: 11000, usdCnyRate: '7.125', amountCents: 78375 });
    const localDetail = (await admin.get(holdings + '/' + local.id)).json();
    expect(localDetail.summary.currentMarketCents).toBe(23000);
    expect((await account()).items).toEqual([]);
    expect((await admin.patch(path, { version: latest.holding.version, type: 'bank_wealth' })).statusCode).toBe(400);
    const incompatible = { version: localDetail.holding.version, type: 'usd_wealth' };
    expect((await admin.patch(holdings + '/' + local.id, incompatible)).statusCode).toBe(400);
  });

  it('blocks invalid, missing or overflowing rates and unit inputs without changing cash or creating events', async () => {
    const { admin, draft, account, create, path, detail } = await setup();
    for (const usdCnyRate of [undefined, '', '0', '-7', '7e0', '7.123456789']) {
      expect((await admin.post(holdings, { ...draft, usdCnyRate })).statusCode).toBe(400);
    }
    for (const invalid of [
      { initialAmount: '20000000' }, { initialAmount: '1.001' }, { initialQuantity: '2' }, { initialUnitPrice: '3' },
      { initialAmount: '0.01', usdCnyRate: '0.001', fee: '0' },
      { type: 'bank_wealth' }, { initialValuation: '20', valuationUsdCnyRate: '0' },
    ]) {
      expect((await admin.post(holdings, { ...draft, ...invalid })).statusCode).toBe(400);
    }
    expect((await account()).items).toEqual([]);
    await create();
    const before = await detail();
    const event = { type: 'buy_more', accountId: draft.accountId, amount: '10' };
    for (const invalid of [{}, { usdCnyRate: '0' }, { usdCnyRate: '7.3', quantity: '2' }]) {
      expect((await admin.post(path + '/events', { ...event, ...invalid })).statusCode).toBe(400);
    }
    expect((await detail()).events).toEqual(before.events);
    expect((await account()).items).toHaveLength(1);
    const zero = await admin.post(path + '/events', { type: 'valuation', amount: '0', usdCnyRate: '7.12345678' });
    expect(zero.json().summary).toMatchObject({ usdMarketCents: 0, currentMarketCents: 0 });
  });

  it('rejects this conversion in a non-CNY ledger while ordinary holdings still use the household currency', async () => {
    const { admin, draft, account, create } = await setup('USD');
    expect((await admin.post(holdings, draft)).statusCode).toBe(400);
    const local = await create({ ...draft, type: 'bank_wealth', usdCnyRate: undefined });
    expect(local.summary.currentMarketCents).toBe(10000);
    expect((await account()).account.balanceCents).toBe(989900);
  });
});
