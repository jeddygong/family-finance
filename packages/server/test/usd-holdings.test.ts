import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { setupAdminAndMember } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const holdings = '/api/holdings';

describe('USD wealth products in a CNY ledger', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  async function setup(currency: 'CNY' | 'USD' | 'EUR' = 'CNY') {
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
    expect((await admin.get('/api/accounts')).json().items).toMatchObject([
      { balanceCents: 924984, linkedMarketCents: 76883 },
    ]);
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
    const relabel = await admin.patch(path, { version: latest.holding.version, type: 'bank_wealth' });
    expect(relabel.statusCode, relabel.body).toBe(200);
    expect(relabel.json().holding).toMatchObject({ type: 'bank_wealth', currency: 'USD' });
    expect((await detail()).events).toEqual(latest.events);
    const incompatible = { version: localDetail.holding.version, type: 'usd_wealth' };
    expect((await admin.patch(holdings + '/' + local.id, incompatible)).statusCode).toBe(400);
  });

  it('only changes future entries to USD on an explicit switch, leaving old trades, marks and cash in CNY', async () => {
    const { admin, draft, accountId, account, create, detail, path } = await setup();
    await create({
      ...draft, type: 'bank_wealth', initialAmount: '700', usdCnyRate: undefined, initialQuantity: '100',
      salesCode: 'TEST01', chinaWealthRegCode: 'Z7000000000001', symbol: 'CNY-A', rememberBankMapping: false,
    });
    const trades = path + '/events';
    const bought = await admin.post(trades, {
      type: 'buy_more', amount: '70', quantity: '10', accountId, occurredOn: '2026-04-28',
    });
    expect(bought.statusCode, bought.body).toBe(201);
    const mark = await admin.post(trades, { type: 'valuation', unitPrice: '7.2', occurredOn: '2026-05-01' });
    expect(mark.statusCode, mark.body).toBe(201);
    const original = await detail();
    const cash = await account();
    const version = original.holding.version;
    for (const change of [{ currency: 'USD' }, { type: 'usd_wealth' }, { type: 'usd_wealth', currency: 'EUR' }]) {
      expect((await admin.patch(path, { version, ...change })).statusCode).toBe(400);
    }
    const switched = await admin.patch(path, { version, type: 'usd_wealth', currency: 'USD' });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(switched.json().holding).toMatchObject({
      type: 'usd_wealth', currency: 'USD', salesCode: 'TEST01', chinaWealthRegCode: '', symbol: '',
    });
    expect(switched.json().summary).toEqual(original.summary);
    expect((await detail()).events).toEqual(original.events);
    expect(await account()).toEqual(cash);

    const legacyTrade = trades + '/' + bought.json().event.id;
    const legacyPatch = { version: bought.json().event.version, amount: '71' };
    expect((await admin.patch(legacyTrade, { ...legacyPatch, usdCnyRate: '7' })).statusCode).toBe(400);
    const updatedTrade = await admin.patch(legacyTrade, legacyPatch);
    expect(updatedTrade.statusCode, updatedTrade.body).toBe(200);
    expect(updatedTrade.json().event).toMatchObject({ amountCents: 7100, usdCnyRate: null, usdAmountCents: null });
    expect((await account()).account.balanceCents).toBe(cash.account.balanceCents - 100);
    const updatedMark = await admin.patch(trades + '/' + mark.json().event.id, {
      version: mark.json().event.version, unitPrice: '7.3',
    });
    expect(updatedMark.statusCode, updatedMark.body).toBe(200);
    expect(updatedMark.json().event).toMatchObject({ amountCents: 80300, usdCnyRate: null, usdAmountCents: null });
    const next = { type: 'valuation', unitPrice: '1.05' };
    expect((await admin.post(trades, next)).statusCode).toBe(400);
    const usd = await admin.post(trades, { ...next, usdCnyRate: '7' });
    expect(usd.statusCode, usd.body).toBe(201);
    expect(usd.json().summary).toMatchObject({ currentMarketCents: 80850, usdMarketCents: 11550, quantity: '110' });
  });

  it('supports optional USD bank links and preserves them across same-currency bank type changes', async () => {
    const { admin, draft, create, path, detail } = await setup();
    const link = { salesCode: 'TEST02', chinaWealthRegCode: 'Z7000000000002', symbol: 'USD-A' };
    const original = await create({ ...draft, ...link, rememberBankMapping: false });
    expect(original.holding).toMatchObject({ ...link, currency: 'USD' });
    const mappings = async () => (await admin.get(holdings + '/bank-mappings')).json().items;
    expect(await mappings()).toEqual([]);
    const bank = await admin.patch(path, { version: original.holding.version, type: 'bank_wealth' });
    expect(bank.statusCode, bank.body).toBe(200);
    expect(bank.json().holding).toMatchObject({ ...link, currency: 'USD' });
    expect(await mappings()).toEqual([]);
    const updated = await admin.patch(path, {
      version: bank.json().holding.version, type: 'usd_wealth', ...link, rememberBankMapping: true,
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json().holding).toMatchObject({ ...link, currency: 'USD' });
    expect(await mappings()).toMatchObject([link]);
    const stock = await admin.patch(path, { version: updated.json().holding.version, type: 'stock' });
    expect(stock.statusCode, stock.body).toBe(200);
    expect(stock.json().holding).toMatchObject({ type: 'stock', currency: 'USD', salesCode: '', chinaWealthRegCode: '', symbol: '' });
    expect((await detail()).events).toEqual(original.events);
  });

  it('can register a USD share in the same edit that switches a local bank product to USD', async () => {
    const { admin, draft, create, path, detail } = await setup();
    const original = await create({ ...draft, type: 'bank_wealth', usdCnyRate: undefined, salesCode: 'TEST03', symbol: 'OLD' });
    const change = {
      version: original.holding.version, currency: 'USD', type: 'usd_wealth', chinaWealthRegCode: 'Z7000000000003',
    };
    expect((await admin.patch(path, change)).statusCode).toBe(400);
    const saved = await admin.patch(path, { ...change, symbol: 'USD-B', rememberBankMapping: true });
    expect(saved.statusCode, saved.body).toBe(200);
    const link = { salesCode: 'TEST03', chinaWealthRegCode: change.chinaWealthRegCode, symbol: 'USD-B' };
    expect(saved.json().holding).toMatchObject({ ...link, type: 'usd_wealth', currency: 'USD' });
    expect((await admin.get(holdings + '/bank-mappings')).json().items).toMatchObject([link]);
    expect((await detail()).events).toEqual(original.events);
  });

  it('allows a home-currency switch outside CNY but never reinterprets another foreign currency as USD', async () => {
    const { admin, draft, create, path } = await setup('EUR');
    const local = await create({ ...draft, type: 'other', usdCnyRate: undefined });
    const change = { type: 'usd_wealth', currency: 'USD' };
    const switched = await admin.patch(path, { version: local.holding.version, ...change });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(switched.json().summary).toEqual(local.summary);
    const other = await create({ ...draft, id: randomUUID(), type: 'fund', currency: 'GBP', usdCnyRate: '1.1' });
    const otherPath = holdings + '/' + other.holding.id;
    expect((await admin.patch(otherPath, { version: other.holding.version, ...change })).statusCode).toBe(400);
    expect((await admin.get(otherPath)).json().events).toEqual(other.events);
  });

  it('blocks invalid, missing or overflowing rates and unit inputs without changing cash or creating events', async () => {
    const { admin, draft, account, create, path, detail } = await setup();
    for (const usdCnyRate of [undefined, '', '0', '-7', '7e0', '7.123456789']) {
      expect((await admin.post(holdings, { ...draft, usdCnyRate })).statusCode).toBe(400);
    }
    for (const invalid of [
      { initialAmount: '20000000' }, { initialAmount: '1.001' }, { initialUnitPrice: '3' },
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

  it('rejects USD wealth in a USD ledger while ordinary holdings still use the household currency', async () => {
    const { admin, draft, account, create, path } = await setup('USD');
    expect((await admin.post(holdings, draft)).statusCode).toBe(400);
    const local = await create({ ...draft, type: 'bank_wealth', usdCnyRate: undefined });
    expect((await admin.patch(path, { version: local.holding.version, type: 'usd_wealth', currency: 'USD' })).statusCode).toBe(400);
    expect(local.summary.currentMarketCents).toBe(10000);
    expect((await account()).account.balanceCents).toBe(989900);
  });

  it('supports base-currency initial principal, foreign units × unit price, repricing and Edit Holding Info', async () => {
    const { admin, draft, accountId, account, path, detail, create, today } = await setup('CNY');
    const request = {
      ...draft,
      name: 'USD Yield Plan',
      type: 'usd_wealth',
      currency: 'USD',
      initialAmount: '72000',
      initialAmountCurrency: 'CNY',
      usdCnyRate: undefined,
      fee: '10',
      funding: 'historical',
      accountId: null,
      defaultAccountId: accountId,
      initialQuantity: '10000',
      initialUnitPrice: '1.033349',
      valuationUsdCnyRate: '6.672576',
    };
    const created = await create(request);
    expect(created.holding.currency).toBe('USD');
    expect(created.events).toMatchObject([
      { type: 'valuation', unitPrice: '1.033349', usdAmountCents: 1033349, amountCents: 6895100, usdCnyRate: '6.672576' },
      { type: 'buy_initial', quantity: '10000', amountCents: 7200000, feeCents: 1000, usdAmountCents: null, usdCnyRate: null },
    ]);
    expect(created.summary).toMatchObject({
      totalBoughtCents: 7201000,
      currentMarketCents: 6895100,
      usdMarketCents: 1033349,
      lastUsdCnyRate: '6.672576',
      quantity: '10000',
      lastUnitPrice: '1.033349',
      cumulativeGainCents: -305900,
    });
    // Idempotent retry works, and changing rate conflicts
    expect((await admin.post(holdings, request)).statusCode).toBe(200);
    expect((await admin.post(holdings, { ...request, valuationUsdCnyRate: '6.7' })).statusCode).toBe(409);

    // Editing base-currency buy_initial does not require an FX rate
    const buyInitial = created.events.find((event: { type: string }) => event.type === 'buy_initial');
    const editedInitial = await admin.patch(`${path}/events/${buyInitial.id}`, {
      version: buyInitial.version,
      amount: '71000',
    });
    expect(editedInitial.statusCode, editedInitial.body).toBe(200);
    expect(editedInitial.json().event).toMatchObject({ amountCents: 7100000, usdAmountCents: null, usdCnyRate: null });

    // Backdated buy_more with quantity reprices the later foreign unit-price valuation (both USD and CNY)
    const topUp = await admin.post(`${path}/events`, {
      type: 'buy_more',
      occurredOn: '2026-04-25',
      amount: '2000',
      quantity: '2000',
      usdCnyRate: '7.0',
      funding: 'historical',
    });
    expect(topUp.statusCode, topUp.body).toBe(201);
    // 12000 * 1.033349 = $12,400.19 -> * 6.672576 = ¥82,741.21
    const afterTopUp = await detail();
    expect(afterTopUp.summary).toMatchObject({
      quantity: '12000',
      usdMarketCents: 1240019,
      currentMarketCents: 8274121,
    });
    expect(afterTopUp.events[0]).toMatchObject({
      type: 'valuation',
      usdAmountCents: 1240019,
      amountCents: 8274121,
    });

    // Edit Holding Info updates initialQuantity & buy_more quantity and reprices foreign unit valuation
    const editedInfo = await admin.patch(path, {
      version: afterTopUp.holding.version,
      initialQuantity: '11000',
      eventEdits: [{ id: topUp.json().event.id, occurredOn: '2026-04-26', quantity: '1000' }],
    });
    expect(editedInfo.statusCode, editedInfo.body).toBe(200);
    expect(editedInfo.json().summary).toMatchObject({ quantity: '12000', usdMarketCents: 1240019, currentMarketCents: 8274121 });

    // Changing holding currency is rejected
    expect((await admin.patch(path, { version: editedInfo.json().holding.version, currency: 'EUR' })).statusCode).toBe(400);
    // Batch valuation by unitPrice on a foreign holding works with FX rate
    const batch = await admin.post(`${holdings}/valuations`, {
      occurredOn: today,
      items: [{ holdingId: draft.id, version: editedInfo.json().holding.version, unitPrice: '1.05', usdCnyRate: '7.0' }],
    });
    expect(batch.statusCode, batch.body).toBe(200);
    // 12000 * 1.05 = $12,600.00 -> * 7.0 = ¥88,200.00
    expect((await detail()).summary).toMatchObject({ usdMarketCents: 1260000, currentMarketCents: 8820000 });
    expect((await account()).items).toEqual([]);
  });

  it('supports arbitrary foreign currencies aggregated in household currency, including zero-decimal ledgers', async () => {
    app = await createTestApp({ now: () => new Date('2026-05-10T04:00:00Z') });
    const { admin, adminUser, institutions, today } = await setupAdminAndMember(app, {
      currency: 'JPY',
      institutionPreset: 'CN',
    });
    const bank = await admin.post('/api/accounts', {
      ownerUserId: adminUser.id, type: 'bank', name: 'JPY Bank', openingAmount: '1000000', openedOn: '2026-04-01',
    });
    expect(bank.statusCode, bank.body).toBe(201);
    const accountId = (await admin.get('/api/accounts')).json().items[0].id;

    const eurFund = await admin.post(holdings, {
      name: 'Euro Equity Fund',
      type: 'fund',
      currency: 'EUR',
      institutionId: institutions[0]!.id,
      firstBoughtOn: '2026-04-20',
      initialAmount: '1000',
      usdCnyRate: '165.5',
      initialQuantity: '100',
      initialUnitPrice: '10.5',
      valuationUsdCnyRate: '166.0',
      funding: 'historical',
      defaultAccountId: accountId,
    });
    expect(eurFund.statusCode, eurFund.body).toBe(201);
    // 1000 EUR * 165.5 = 165,500 JPY; 100 * 10.5 EUR = 1,050 EUR * 166 = 174,300 JPY
    expect(eurFund.json().holding.currency).toBe('EUR');
    expect(eurFund.json().summary).toMatchObject({
      totalBoughtCents: 16550000,
      currentMarketCents: 17430000,
      usdMarketCents: 105000,
      cumulativeGainCents: 880000,
    });

    const usdPlan = await admin.post(holdings, {
      name: 'USD Deposit Plan',
      type: 'usd_wealth',
      institutionId: institutions[0]!.id,
      firstBoughtOn: '2026-04-20',
      initialAmount: '150000',
      initialAmountCurrency: 'JPY',
      initialValuation: '1020',
      valuationUsdCnyRate: '151.0',
      funding: 'historical',
      defaultAccountId: accountId,
    });
    expect(usdPlan.statusCode, usdPlan.body).toBe(201);
    // 1020 USD * 151.0 = 154,020 JPY
    expect(usdPlan.json().holding.currency).toBe('USD');
    expect(usdPlan.json().summary).toMatchObject({
      totalBoughtCents: 15000000,
      currentMarketCents: 15402000,
      usdMarketCents: 102000,
      cumulativeGainCents: 402000,
    });

    // Overview aggregates both EUR and USD holdings in household currency (JPY)
    const overview = (await admin.get(holdings)).json();
    expect(overview.totals).toEqual({
      totalMarketCents: 17430000 + 15402000,
      totalGainCents: 880000 + 402000,
    });

    // Batch valuation handles two different foreign currencies with separate rates
    const batch = await admin.post(`${holdings}/valuations`, {
      occurredOn: today,
      items: [
        { holdingId: eurFund.json().holding.id, version: eurFund.json().holding.version, unitPrice: '11', usdCnyRate: '167' },
        { holdingId: usdPlan.json().holding.id, version: usdPlan.json().holding.version, amount: '1030', usdCnyRate: '152' },
      ],
    });
    expect(batch.statusCode, batch.body).toBe(200);
    const afterBatch = (await admin.get(holdings)).json();
    // 100 * 11 * 167 = 183,700 JPY; 1030 * 152 = 156,560 JPY
    expect(afterBatch.totals.totalMarketCents).toBe(18370000 + 15656000);
  });
});
