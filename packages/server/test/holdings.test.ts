import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { HOLDING_TYPES, MESSAGES } from '@family-finance/shared';
import { runOnlineBackup } from '../src/scripts/backup';
import { createTestApp } from './helpers/create-test-app';
import { createSessionClient, setupAdminAndMember, setupLedger } from './helpers/api-client';

describe('holdings, institutions & backup modules', () => {
  const apps: FastifyInstance[] = [];
  const tempDirs: string[] = [];

  async function makeApp(nowRef?: { current: Date }, databasePath = ':memory:') {
    const app = await createTestApp({
      now: nowRef ? () => nowRef.current : () => new Date('2026-05-10T04:00:00.000Z'),
      env: { DATABASE_PATH: databasePath },
    });
    apps.push(app);
    return app;
  }

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) await app.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows an empty preset, custom institution names and all asset types', async () => {
    const admin = createSessionClient(await makeApp());
    const setup = await admin.post('/api/setup', {
      familyName: 'Home', nickname: 'Alex', email: 'alex@example.com', password: 'Password123!',
      currency: 'GBP', institutionPreset: 'none',
    });
    await admin.post('/api/accounts', {
      name: 'Bank', type: 'bank', ownerUserId: setup.json().user.id, openingAmount: '0', openedOn: setup.json().today,
    });
    const defaultAccountId = (await admin.get('/api/accounts/options')).json().items[0].id;
    expect((await admin.get('/api/institutions')).json().items).toEqual([]);
    const created = await admin.post('/api/institutions', { name: 'My Favourite Investment Bank' });
    const institutionId = created.json().institution.id;
    const draft = {
      name: 'Investment product with a longer name',
      institutionId,
      funding: 'historical', defaultAccountId, initialAmount: '12.34',
    };
    for (const type of HOLDING_TYPES) {
      const result = await admin.post('/api/holdings', { ...draft, type, maturityOn: '2027-01-01' });
      if (type === 'usd_wealth') {
        expect(result.statusCode).toBe(400);
        continue;
      }
      expect(result.statusCode).toBe(201);
      expect(result.json().holding).toMatchObject({
        type,
        maturityOn: '2027-01-01',
        summary: { currentMarketCents: 1234 },
      });
    }
    expect((await admin.post('/api/holdings', { ...draft, type: 'unknown' })).statusCode).toBe(400);
  });

  it('records a bank wealth product using a manual total or a unit price without requiring a market or maturity', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp());
    const draft = {
      type: 'bank_wealth', institutionId: institutions[0]!.id, firstBoughtOn: '2026-03-01',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '1000',
    };
    const total = await admin.post('/api/holdings', {
      ...draft, name: 'Bank plan', initialValuation: '1025.50',
    });
    expect(total.statusCode).toBe(201);
    expect(total.json()).toMatchObject({
      holding: { type: 'bank_wealth', symbol: '', exchange: '', maturityOn: null },
      summary: { currentMarketCents: 102550, cumulativeGainCents: 2550, quantity: null },
    });
    const units = await admin.post('/api/holdings', {
      ...draft, name: '30-day plan', symbol: '133064A', initialQuantity: '1000', initialUnitPrice: '1.0255',
    });
    expect(units.statusCode).toBe(201);
    expect(units.json()).toMatchObject({
      holding: { type: 'bank_wealth', symbol: '133064A', exchange: '', maturityOn: null },
      summary: { currentMarketCents: 102550, cumulativeGainCents: 2550, quantity: '1000' },
    });
  });

  it('backfills gold at a total value without a weight, exchange or account debit', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp());
    const created = await admin.post('/api/holdings', {
      type: 'gold', name: 'Gold bar', institutionId: institutions[0]!.id, firstBoughtOn: '2026-03-01',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '1000', initialValuation: '1075.50',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      holding: { type: 'gold', symbol: '', exchange: '', maturityOn: null },
      summary: { quantity: null, currentMarketCents: 107550, cumulativeGainCents: 7550 },
    });
    expect((await admin.get('/api/accounts/' + adminAccountId)).json().items).toEqual([]);
  });

  it('prices fractional grams of gold after a purchase, top-up and partial sale', async () => {
    const { admin, adminUser, institutions } = await setupAdminAndMember(await makeApp());
    await admin.post('/api/accounts', {
      name: 'Bank', type: 'bank', ownerUserId: adminUser.id, openingAmount: '2000', openedOn: '2026-04-01',
    });
    const accountId = (await admin.get('/api/accounts')).json().items[0].id;
    const created = await admin.post('/api/holdings', {
      type: 'gold', name: 'Gold savings', institutionId: institutions[0]!.id, accountId,
      initialAmount: '1250', initialQuantity: '2.5', initialUnitPrice: '510',
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().summary).toMatchObject({ quantity: '2.5', currentMarketCents: 127500 });
    const events = '/api/holdings/' + created.json().holding.id + '/events';
    const add = await admin.post(events, { accountId, type: 'buy_more', amount: '325', quantity: '0.625' });
    expect(add.json().summary.quantity).toBe('3.125');
    const sell = await admin.post(events, { accountId, type: 'redeem_part', amount: '455', quantity: '0.875' });
    expect(sell.json().summary.quantity).toBe('2.25');
    const mark = await admin.post(events, { type: 'valuation', unitPrice: '534.56' });
    expect(mark.json().summary).toMatchObject({
      quantity: '2.25', lastUnitPrice: '534.56', currentMarketCents: 120276, cumulativeGainCents: 8276,
    });
    expect((await admin.get('/api/accounts/wealth')).json().current).toMatchObject({
      liquidCents: 88000, totalAssetsCents: 208276,
    });
  });

  it('keeps history, account links and balances when reclassifying a legacy holding as a bank product', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp());
    const created = await admin.post('/api/holdings', {
      type: 'money_market', name: '30-day plan', symbol: '133064A', institutionId: institutions[0]!.id,
      funding: 'historical', defaultAccountId: adminAccountId, firstBoughtOn: '2026-03-01', initialAmount: '1000',
    });
    expect(created.statusCode).toBe(201);
    const url = '/api/holdings/' + created.json().holding.id;
    const account = async () => (await admin.get('/api/accounts/' + adminAccountId)).json();
    const wealth = async () => (await admin.get('/api/accounts/wealth')).json().history;
    expect((await admin.post(url + '/events', {
      type: 'dividend', accountId: adminAccountId, amount: '8', fee: '0.50',
    })).statusCode).toBe(201);
    const previous = (await admin.get(url)).json();
    expect(previous.holding.type).toBe('money_market');
    const balances = await account();
    expect(balances.account.balanceCents).toBe(750);
    const history = await wealth();
    const updated = await admin.patch(url, { version: previous.holding.version, type: 'bank_wealth' });
    expect(updated.statusCode).toBe(200);
    const saved = (await admin.get(url)).json();
    expect(saved.holding).toMatchObject({
      type: 'bank_wealth', symbol: '133064A', defaultAccountId: adminAccountId, firstBoughtOn: '2026-03-01',
    });
    expect(saved.events).toEqual(previous.events);
    expect(saved.summary).toEqual(previous.summary);
    expect(await account()).toEqual(balances);
    expect(await wealth()).toEqual(history);
  });

  it('Section 5.6 + TF10 + TF11: 6-step calculation, excess redeem blocked, settle/delete/restore, idempotency, and zero impact on daily/monthly ledger', async () => {
    const nowRef = { current: new Date('2026-05-10T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, categories, institutions, adminAccountId } = await setupLedger(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;
    const alipay = institutions.find((i) => i.name === '支付宝')!;

    // Seed baseline daily transaction to verify TF11 isolation
    await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '42.00',
      categoryId: food.id,
      date: '2026-05-10',
    });
    const baselineDay = (await admin.get('/api/transactions/day?date=2026-05-10')).json().totals;
    const baselineMonth = (await admin.get('/api/transactions/month?month=2026-05')).json().totals;

    // Step 1: 2026-03-01 buy_initial 10,000.00
    const step1 = await admin.post('/api/holdings', {
      name: '余额宝',
      institutionId: alipay.id,
      type: 'demand',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '10000.00',
      firstBoughtOn: '2026-03-01',
    });
    expect(step1.statusCode).toBe(201);
    const holdingId = step1.json().holding.id as string;
    const buyInitialEventId = step1.json().events[0].id as string;
    expect(step1.json().summary).toMatchObject({
      status: 'active',
      currentMarketCents: 1_000_000,
      totalBoughtCents: 1_000_000,
      totalRedeemedCents: 0,
      cumulativeGainCents: 0,
    });

    // Preference lastInstitutionId updated
    expect((await admin.get('/api/family')).json().preferences.lastInstitutionId).toBe(alipay.id);

    // Step 2: 2026-03-31 valuation 10,050.00
    const step2 = await admin.post(`/api/holdings/${holdingId}/events`, {
      type: 'valuation',
      occurredOn: '2026-03-31',
      amount: '10050.00',
    });
    expect(step2.statusCode).toBe(201);
    expect(step2.json().summary).toMatchObject({
      currentMarketCents: 1_005_000,
      totalBoughtCents: 1_000_000,
      totalRedeemedCents: 0,
      cumulativeGainCents: 5_000,
    });

    // Step 3: 2026-04-02 buy_more 1,000.00 (with UUID idempotency test)
    const step3Id = randomUUID();
    const step3 = await admin.post(`/api/holdings/${holdingId}/events`, {
      id: step3Id,
      funding: 'historical', type: 'buy_more',
      occurredOn: '2026-04-02',
      amount: '1000.00',
    });
    expect(step3.statusCode).toBe(201);
    expect(step3.json().summary).toMatchObject({
      currentMarketCents: 1_105_000,
      totalBoughtCents: 1_100_000,
      totalRedeemedCents: 0,
      cumulativeGainCents: 5_000,
    });

    const step3Retry = await admin.post(`/api/holdings/${holdingId}/events`, {
      id: step3Id,
      funding: 'historical', type: 'buy_more',
      occurredOn: '2026-04-02',
      amount: '1000.00',
    });
    expect(step3Retry.statusCode).toBe(200);
    expect(step3Retry.json().event.id).toBe(step3Id);

    // Step 4: 2026-04-10 redeem_part 5,000.00
    const step4 = await admin.post(`/api/holdings/${holdingId}/events`, {
      funding: 'historical', type: 'redeem_part',
      occurredOn: '2026-04-10',
      amount: '5000.00',
    });
    expect(step4.statusCode).toBe(201);
    expect(step4.json().summary).toMatchObject({
      currentMarketCents: 605_000,
      totalBoughtCents: 1_100_000,
      totalRedeemedCents: 500_000,
      cumulativeGainCents: 5_000,
    });

    // TF10: excess redeem_part 7,000.00 blocked
    const excessRedeem = await admin.post(`/api/holdings/${holdingId}/events`, {
      funding: 'historical', type: 'redeem_part',
      occurredOn: '2026-04-15',
      amount: '7000.00',
    });
    expect(excessRedeem.statusCode).toBe(400);
    expect(excessRedeem.json().message).toBe(MESSAGES.holdingRedeemExceedsMarket);

    // Step 5: 2026-04-30 valuation 6,080.00
    const step5 = await admin.post(`/api/holdings/${holdingId}/events`, {
      type: 'valuation',
      occurredOn: '2026-04-30',
      amount: '6080.00',
    });
    expect(step5.statusCode).toBe(201);
    expect(step5.json().summary).toMatchObject({
      currentMarketCents: 608_000,
      totalBoughtCents: 1_100_000,
      totalRedeemedCents: 500_000,
      cumulativeGainCents: 8_000,
    });

    // Step 6: 2026-05-06 redeem_all 6,090.00 -> settled
    const step6 = await admin.post(`/api/holdings/${holdingId}/events`, {
      funding: 'historical', type: 'redeem_all',
      occurredOn: '2026-05-06',
      amount: '6090.00',
    });
    expect(step6.statusCode).toBe(201);
    const redeemAllEventId = step6.json().event.id as string;
    expect(step6.json().summary).toMatchObject({
      status: 'settled',
      currentMarketCents: 0,
      totalBoughtCents: 1_100_000,
      totalRedeemedCents: 1_109_000,
      cumulativeGainCents: 9_000,
      settledOn: '2026-05-06',
    });

    // Overview puts holding in settled, active totals are 0
    const overviewSettled = await admin.get('/api/holdings');
    expect(overviewSettled.json().totals).toEqual({ totalMarketCents: 0, totalGainCents: 0 });
    expect(overviewSettled.json().groups).toHaveLength(0);
    expect(overviewSettled.json().settled).toHaveLength(1);

    // Cannot delete buy_initial
    expect(
      (await admin.delete(`/api/holdings/${holdingId}/events/${buyInitialEventId}`)).statusCode,
    ).toBe(400);

    // Delete Step 6 redeem_all -> returns to active with Step 5 numbers
    const delStep6 = await admin.delete(`/api/holdings/${holdingId}/events/${redeemAllEventId}`);
    expect(delStep6.statusCode).toBe(200);
    expect(delStep6.json().summary).toMatchObject({
      status: 'active',
      currentMarketCents: 608_000,
      cumulativeGainCents: 8_000,
    });

    // Restore Step 6 within 5s -> settled again with Step 6 numbers
    nowRef.current = new Date(nowRef.current.getTime() + 4_000);
    const restoreStep6 = await admin.post(
      `/api/holdings/${holdingId}/events/${redeemAllEventId}/restore`,
    );
    expect(restoreStep6.statusCode).toBe(200);
    expect(restoreStep6.json().summary).toMatchObject({
      status: 'settled',
      currentMarketCents: 0,
      totalRedeemedCents: 1_109_000,
      cumulativeGainCents: 9_000,
    });

    // Delete entire holding -> restore within grace window preserves all events
    const delHolding = await admin.delete(`/api/holdings/${holdingId}`);
    expect(delHolding.statusCode).toBe(200);
    expect((await admin.get(`/api/holdings/${holdingId}`)).statusCode).toBe(404);

    const restoreHolding = await admin.post(`/api/holdings/${holdingId}/restore`);
    expect(restoreHolding.statusCode).toBe(200);
    expect(restoreHolding.json().events).toHaveLength(6);
    expect(restoreHolding.json().summary.cumulativeGainCents).toBe(9_000);

    // TF11: daily & monthly ledger totals unchanged to the cent
    expect((await admin.get('/api/transactions/day?date=2026-05-10')).json().totals).toEqual(
      baselineDay,
    );
    expect((await admin.get('/api/transactions/month?month=2026-05')).json().totals).toEqual(
      baselineMonth,
    );
  });

  it('TF12: 30-day maturity & stale valuation attention banners, member 403 permissions, buy_initial date sync, and institution lifecycle', async () => {
    const nowRef = { current: new Date('2026-05-10T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, member, adminUser, memberUser, institutions, adminAccountId, memberAccountId } = await setupLedger(app);

    const cmb = institutions.find((i) => i.name === '招商银行')!;

    // 1) Fixed product maturing in 20 days (2026-05-30), owned by admin
    const fixedRes = await admin.post('/api/holdings', {
      name: '招行定期90天',
      institutionId: cmb.id,
      type: 'fixed',
      ownerUserId: adminUser.id,
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '50000.00',
      firstBoughtOn: '2026-05-01',
      maturityOn: '2026-05-30',
    });
    expect(fixedRes.statusCode).toBe(201);
    const fixedHolding = fixedRes.json().holding;
    const fixedInitialEvent = fixedRes.json().events[0];

    // 2) Fund product whose last valuation was 31 days ago (2026-04-09), owned by admin
    const staleRes = await admin.post('/api/holdings', {
      name: '沪深300指数',
      institutionId: cmb.id,
      type: 'fund',
      ownerUserId: adminUser.id,
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '20000.00',
      firstBoughtOn: '2026-04-01',
    });
    expect(staleRes.statusCode).toBe(201);
    const staleHoldingId = staleRes.json().holding.id as string;
    await admin.post(`/api/holdings/${staleHoldingId}/events`, {
      type: 'valuation',
      occurredOn: '2026-04-09',
      amount: '21000.00',
    });

    // Member checks overview: both appear in attention, canEdit is false
    const memberOverview = await member.get('/api/holdings');
    expect(memberOverview.statusCode).toBe(200);
    const body = memberOverview.json();
    expect(body.attention.maturingOrOverdue).toHaveLength(1);
    expect(body.attention.maturingOrOverdue[0].id).toBe(fixedHolding.id);
    expect(body.attention.staleValuation).toHaveLength(1);
    expect(body.attention.staleValuation[0].id).toBe(staleHoldingId);
    expect(body.groups[0].items.every((item: { canEdit: boolean }) => item.canEdit === false)).toBe(
      true,
    );

    // Member can view detail, but gets 403 on write endpoints
    const memberDetail = await member.get(`/api/holdings/${fixedHolding.id}`);
    expect(memberDetail.statusCode).toBe(200);
    expect(memberDetail.json().holding.canEdit).toBe(false);

    expect(
      (
        await member.patch(`/api/holdings/${fixedHolding.id}`, {
          version: 1,
          note: '成员试图修改',
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await member.post(`/api/holdings/${fixedHolding.id}/events`, {
          type: 'valuation',
          occurredOn: '2026-05-10',
          amount: '50100.00',
        })
      ).statusCode,
    ).toBe(403);

    expect((await member.delete(`/api/holdings/${fixedHolding.id}`)).statusCode).toBe(403);

    // Member CAN create and edit their own holding
    const memberOwn = await member.post('/api/holdings', {
      name: '妈妈零钱通',
      institutionId: cmb.id,
      type: 'demand',
      ownerUserId: memberUser.id,
      funding: 'historical', defaultAccountId: memberAccountId, initialAmount: '3000.00',
      firstBoughtOn: '2026-05-05',
      initialValuation: '3012.34',
    });
    expect(memberOwn.statusCode).toBe(201);
    expect(memberOwn.json().holding.canEdit).toBe(true);
    expect(memberOwn.json().summary.cumulativeGainCents).toBe(1234);

    // Optimistic lock conflict on holding update
    const editOk = await member.patch(`/api/holdings/${memberOwn.json().holding.id}`, {
      version: 1,
      note: '活期备用',
    });
    expect(editOk.statusCode).toBe(200);
    const editConflict = await member.patch(`/api/holdings/${memberOwn.json().holding.id}`, {
      version: 1,
      note: '旧版本覆盖',
    });
    expect(editConflict.statusCode).toBe(409);

    // Editing buy_initial date syncs holdings.firstBoughtOn and validates fixed maturityOn
    const syncInitial = await admin.patch(
      `/api/holdings/${fixedHolding.id}/events/${fixedInitialEvent.id}`,
      {
        version: 1,
        occurredOn: '2026-05-02',
      },
    );
    expect(syncInitial.statusCode).toBe(200);
    expect((await admin.get(`/api/holdings/${fixedHolding.id}`)).json().holding.firstBoughtOn).toBe(
      '2026-05-02',
    );

    // Institution CRUD: rename preset, create custom, block delete when in use, allow delete after expired soft-delete
    const renamePreset = await admin.patch(`/api/institutions/${cmb.id}`, { name: '招行财富' });
    expect(renamePreset.statusCode).toBe(200);
    expect(renamePreset.json().institution.name).toBe('招行财富');

    const newInstRes = await admin.post('/api/institutions', { name: '天天基金' });
    expect(newInstRes.statusCode).toBe(201);
    const newInstId = newInstRes.json().institution.id as string;

    const tempHolding = await admin.post('/api/holdings', {
      name: '临时基金',
      institutionId: newInstId,
      type: 'fund',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '100.00',
      firstBoughtOn: '2026-05-10',
    });
    expect((await admin.delete(`/api/institutions/${newInstId}`)).statusCode).toBe(400);

    await admin.delete(`/api/holdings/${tempHolding.json().holding.id}`);
    nowRef.current = new Date(nowRef.current.getTime() + 16_000);
    expect((await admin.delete(`/api/institutions/${newInstId}`)).statusCode).toBe(200);
  });

  it('persists precise prices and dividends and reports daily returns independently of the cash ledger', async () => {
    const app = await makeApp();
    const { admin, member, institutions, adminAccountId } = await setupLedger(app);
    const draft = {
      name: 'Sample fund', type: 'fund', symbol: ' EX1 ', exchange: ' XNYS ',
      institutionId: institutions[0]!.id, firstBoughtOn: '2026-05-09',
      funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '1000', initialQuantity: '10', initialUnitPrice: '101.25000001',
    };
    for (const invalid of [
      { symbol: 'A'.repeat(33) }, { exchange: 'A\nB' }, { initialValuation: '1013' },
      { initialQuantity: '0' }, { initialQuantity: '' }, { initialUnitPrice: '1.000000001' },
    ]) {
      expect((await admin.post('/api/holdings', { ...draft, ...invalid })).statusCode).toBe(400);
    }
    const response = await admin.post('/api/holdings', draft);
    expect(response.statusCode).toBe(201);
    const { holding, events } = response.json();
    const path = '/api/holdings/' + holding.id;
    expect(holding).toMatchObject({ symbol: 'EX1', exchange: 'XNYS', version: 1 });
    expect(events[1]).toMatchObject({ type: 'buy_initial', quantity: '10', unitPrice: null });
    expect(events[0]).toMatchObject({
      type: 'valuation', unitPrice: '101.25000001', amountCents: 101250, version: 1,
    });
    const edited = await admin.patch(path, { version: 1, exchange: 'XLON', symbol: 'ABC' });
    expect(edited.json().holding).toMatchObject({ symbol: 'ABC', exchange: 'XLON' });
    expect((await admin.patch(path, { version: 2, symbol: 'A'.repeat(33) })).statusCode).toBe(400);
    const payout = await admin.post(path + '/events', { funding: 'historical', type: 'dividend', amount: '1.50' });
    expect(payout.statusCode).toBe(201);
    expect(payout.json().summary).toMatchObject({
      totalRedeemedCents: 0, currentMarketCents: 101250, totalDividendCents: 150,
      cumulativeGainCents: 1400, dailyGainCents: 1400, quantity: '10',
    });
    expect((await admin.get('/api/transactions/day?date=2026-05-10')).json().items).toEqual([]);
    const report = '/api/holdings/performance';
    expect((await createSessionClient(app).get(report)).statusCode).toBe(401);
    const { items, today } = (await member.get(report)).json();
    expect(today).toBe('2026-05-10');
    expect(items).toHaveLength(1);
    expect(items[0].holdingId).toBe(holding.id);
    expect(items[0].points.at(-1)).toMatchObject({
      date: today, kind: 'daily', gainCents: 1400, marketCents: 101250, returnPct: 1.4,
    });
    await admin.post(path + '/events', { funding: 'historical', type: 'redeem_all', amount: '1010' });
    const settled = (await member.get(report)).json().items[0].points.at(-1);
    expect(settled).toMatchObject({ settled: true, cumulativeGainCents: 1150 });
    await admin.delete(path);
    expect((await member.get(report)).json().items).toEqual([]);
    await admin.post(path + '/restore');
    expect((await member.get(report)).json().items[0].points.at(-1)).toEqual(settled);
  });

  it('revalues later prices after backdated changes, including delete and undo, and protects affected versions', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp());
    const created = await admin.post('/api/holdings', {
      institutionId: institutions[0]!.id, name: 'Legacy', funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '25',
      firstBoughtOn: '2026-05-01',
    });
    const path = '/api/holdings/' + created.json().holding.id;
    const events = path + '/events';
    const details = async () => (await admin.get(path)).json();
    const price = { type: 'valuation', unitPrice: '10.00', occurredOn: '2026-05-02' };
    expect((await admin.post(events, price)).statusCode).toBe(400);
    const firstPrice = await admin.post(events, { ...price, quantity: '2.50' });
    expect(firstPrice.statusCode).toBe(201);
    const later = await admin.post(events, { ...price, unitPrice: '14', occurredOn: '2026-05-04' });
    expect(later.json().event.amountCents).toBe(3500);
    const inserted = await admin.post(events, {
      funding: 'historical', type: 'buy_more', amount: '15', quantity: '1.5', occurredOn: '2026-05-03',
    });
    expect(inserted.json().summary).toMatchObject({ quantity: '4', currentMarketCents: 5600 });
    const purchase = events + '/' + inserted.json().event.id;
    const nav = events + '/' + later.json().event.id;
    expect((await details()).events[0]).toMatchObject({ version: 2, amountCents: 5600 });
    expect((await admin.patch(nav, { version: 1, unitPrice: '7' })).statusCode).toBe(409);
    const edited = await admin.patch(purchase, { version: 1, quantity: '1.25' });
    expect(edited.json().summary.currentMarketCents).toBe(5250);
    expect((await details()).events[0]).toMatchObject({ version: 3, amountCents: 5250 });
    expect((await admin.delete(events + '/' + firstPrice.json().event.id)).statusCode).toBe(400);
    expect((await admin.delete(purchase)).json().summary.currentMarketCents).toBe(3500);
    expect((await admin.post(purchase + '/restore')).json().summary.currentMarketCents).toBe(5250);
    expect((await details()).events[0]).toMatchObject({ version: 5, amountCents: 5250 });
    const partial = { funding: 'historical', type: 'redeem_part', amount: '7', quantity: '0.5' };
    expect((await admin.post(events, { ...partial, quantity: '5' })).statusCode).toBe(400);
    const redeemed = await admin.post(events, partial);
    expect(redeemed.json().summary.quantity).toBe('3.25');
    const total = await admin.patch(nav, { version: 5, amount: '54' });
    expect(total.json().event).toMatchObject({ amountCents: 5400, unitPrice: null });
    const perUnit = await admin.patch(nav, { version: 6, unitPrice: '16' });
    expect(perUnit.json().event).toMatchObject({ amountCents: 6000, unitPrice: '16' });
  });

  it('rolls back an entire batch on unauthorized, stale, duplicate or invalid rows and applies both valuation modes', async () => {
    const app = await makeApp();
    const { admin, member, institutions, adminAccountId, memberAccountId } = await setupLedger(app);
    const base = {
      institutionId: institutions[0]!.id, firstBoughtOn: '2026-05-08', funding: 'historical', initialAmount: '100',
    };
    const a = (await member.post('/api/holdings', { ...base, name: 'Cash', defaultAccountId: memberAccountId })).json().holding;
    const b = (await admin.post('/api/holdings', { ...base, name: 'ETF', initialQuantity: '2', defaultAccountId: adminAccountId })).json().holding;
    const route = '/api/holdings/valuations';
    const occurredOn = '2026-05-10';
    const first = { holdingId: a.id, version: a.version, amount: '0' };
    const second = { holdingId: b.id, version: b.version, unitPrice: '60.004' };
    const request = { occurredOn, items: [first, second] };
    expect((await createSessionClient(app).post(route, request)).statusCode).toBe(401);
    expect((await member.post(route, request)).statusCode).toBe(403);
    expect((await admin.post(route, { ...request, occurredOn: '2026-05-11' })).statusCode).toBe(400);
    for (const items of [
      [], [first, first], Array(101).fill(first), [first, { ...second, amount: '999' }],
      [first, { ...second, unitPrice: '-1' }], [first, { ...second, unitPrice: '' }],
    ]) {
      expect((await admin.post(route, { occurredOn, items })).statusCode).toBe(400);
    }
    const path = '/api/holdings/' + b.id;
    const added = await admin.post(path + '/events', {
      funding: 'historical', type: 'buy_more', occurredOn: '2026-05-09', amount: '50', quantity: '1',
    });
    expect(added.statusCode).toBe(201);
    expect((await admin.post(route, request)).statusCode).toBe(409);
    const before = (await admin.get('/api/holdings/' + a.id)).json();
    expect(before.events).toHaveLength(1);
    expect(before.holding.version).toBe(a.version);
    second.version = (await admin.get(path)).json().holding.version;
    const saved = await admin.post(route, request);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ updatedCount: 2 });
    expect((await admin.post(route, request)).statusCode).toBe(409);
    expect((await admin.get('/api/holdings/' + a.id)).json().summary.currentMarketCents).toBe(0);
    const after = (await admin.get(path)).json();
    expect(after.summary).toMatchObject({ currentMarketCents: 18001, dailyGainCents: null });
    expect(after.events).toHaveLength(3);
    expect(after.events[0]).toMatchObject({ amountCents: 18001, unitPrice: '60.004' });
    const report = (await admin.get('/api/holdings/performance')).json();
    const history = report.items.find((item: {holdingId: string}) => item.holdingId === b.id);
    expect(history.points.at(-1)).toMatchObject({ kind: 'interval', gainCents: 3001 });
  });

  it('keeps fractional NAV for JPY and rounds only the final holding value', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp(), {
      currency: 'JPY', institutionPreset: 'US',
    });
    const created = await admin.post('/api/holdings', {
      name: 'Unit trust', funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '90', initialQuantity: '10.50',
      initialUnitPrice: '11.125', institutionId: institutions[0]!.id,
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().events[0]).toMatchObject({ amountCents: 11700, unitPrice: '11.125' });
    const path = '/api/holdings/' + created.json().holding.id;
    const detail = (await admin.get(path)).json();
    expect(detail.summary.currentMarketCents).toBe(11700);
    expect((await admin.get('/api/holdings')).json().totals.totalMarketCents).toBe(11700);
    const report = (await admin.get('/api/holdings/performance')).json();
    expect(report.items[0].points.at(-1).marketCents).toBe(11700);
  });

  it('checks historical dates and replays the current share history on valuation undo', async () => {
    const { admin, institutions, adminAccountId } = await setupLedger(await makeApp());
    const { holding, events } = (await admin.post('/api/holdings', {
      name: 'Backfill', institutionId: institutions[0]!.id,
      firstBoughtOn: '2026-05-01', funding: 'historical', defaultAccountId: adminAccountId, initialAmount: '50', initialQuantity: '5',
    })).json();
    const path = '/api/holdings/' + holding.id;
    const eventPath = path + '/events';
    const first = eventPath + '/' + events[0].id;
    const price = await admin.post(eventPath, {
      type: 'valuation', unitPrice: '11', occurredOn: '2026-05-03',
    });
    const pricePath = eventPath + '/' + price.json().event.id;
    const movePurchase = { version: 1, occurredOn: '2026-05-04' };
    expect((await admin.patch(first, movePurchase)).statusCode).toBe(400);
    expect((await admin.delete(pricePath)).statusCode).toBe(200);
    expect((await admin.patch(first, movePurchase)).statusCode).toBe(200);
    expect((await admin.post(pricePath + '/restore')).statusCode).toBe(400);
    expect((await admin.get(path)).json().events).toHaveLength(1);
    expect((await admin.patch(first, {
      version: 2, occurredOn: '2026-05-01', quantity: '6.5',
    })).statusCode).toBe(200);
    const restored = await admin.post(pricePath + '/restore');
    expect(restored.json().event).toMatchObject({ unitPrice: '11', amountCents: 7150, version: 2 });
    const after = (await admin.get(path)).json();
    expect(after.holding.version).toBe(6);
    expect(after.summary).toMatchObject({ quantity: '6.5', currentMarketCents: 7150 });
    expect((await admin.post(pricePath + '/restore')).statusCode).toBe(200);
    expect((await admin.get(path)).json()).toEqual(after);
  });

  it('edits first purchase date, optional maturity date, buy-more dates, and units atomically via PATCH /api/holdings/:id', async () => {
    const nowRef = { current: new Date('2026-05-20T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, adminUser, institutions, adminAccountId } = await setupLedger(app);
    const bankId = institutions[0]!.id;

    const accRes = await admin.post('/api/accounts', {
      name: 'Wealth Bank',
      type: 'bank',
      ownerUserId: adminUser.id,
      openingAmount: '15015',
      openedOn: '2026-04-05',
    });
    expect(accRes.statusCode).toBe(201);
    const bankAccountId = (await admin.get('/api/accounts')).json().items.find(
      (item: { name: string }) => item.name === 'Wealth Bank',
    ).id as string;

    const created = await admin.post('/api/holdings', {
      name: 'Sample Bond Fund',
      institutionId: bankId,
      type: 'fund',
      ownerUserId: adminUser.id,
      accountId: bankAccountId,
      initialAmount: '10000',
      fee: '10',
      initialQuantity: '10000',
      firstBoughtOn: '2026-04-10',
    });
    expect(created.statusCode).toBe(201);
    const holdingId = created.json().holding.id as string;
    const path = `/api/holdings/${holdingId}`;

    const buyMore1 = await admin.post(`${path}/events`, {
      type: 'buy_more',
      occurredOn: '2026-04-15',
      amount: '5000',
      fee: '5',
      quantity: '5000',
      accountId: bankAccountId,
    });
    expect(buyMore1.statusCode).toBe(201);
    const buyMore1Id = buyMore1.json().event.id as string;

    const buyMore2 = await admin.post(`${path}/events`, {
      type: 'buy_more',
      occurredOn: '2026-04-20',
      amount: '2000',
      quantity: '2000',
      funding: 'historical',
    });
    expect(buyMore2.statusCode).toBe(201);
    const buyMore2Id = buyMore2.json().event.id as string;

    const valRes = await admin.post(`${path}/events`, {
      type: 'valuation',
      occurredOn: '2026-05-01',
      unitPrice: '1.1000',
    });
    expect(valRes.statusCode).toBe(201);
    expect(valRes.json().summary).toMatchObject({ quantity: '17000', currentMarketCents: 1870000 });

    let detail = (await admin.get(path)).json();
    const currentVersion = detail.holding.version as number;

    const patched = await admin.patch(path, {
      version: currentVersion,
      firstBoughtOn: '2026-04-08',
      maturityOn: '2026-06-05',
      initialQuantity: '9800',
      eventEdits: [
        { id: buyMore1Id, occurredOn: '2026-04-14', quantity: '4900' },
        { id: buyMore2Id, occurredOn: '2026-04-22', quantity: '2300' },
      ],
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().holding).toMatchObject({
      firstBoughtOn: '2026-04-08',
      maturityOn: '2026-06-05',
      summary: {
        quantity: '17000',
        currentMarketCents: 1870000,
        daysUntilMaturity: 16,
        isMaturingSoonOrOverdue: true,
      },
    });

    detail = (await admin.get(path)).json();
    const initialRow = detail.events.find((e: { type: string }) => e.type === 'buy_initial');
    const bm1Row = detail.events.find((e: { id: string }) => e.id === buyMore1Id);
    const bm2Row = detail.events.find((e: { id: string }) => e.id === buyMore2Id);
    expect(initialRow).toMatchObject({ occurredOn: '2026-04-08', quantity: '9800', accountId: bankAccountId, feeCents: 1000 });
    expect(bm1Row).toMatchObject({ occurredOn: '2026-04-14', quantity: '4900', accountId: bankAccountId, feeCents: 500 });
    expect(bm2Row).toMatchObject({ occurredOn: '2026-04-22', quantity: '2300', accountId: null });

    const repriced = await admin.patch(path, {
      version: detail.holding.version,
      maturityOn: null,
      initialQuantity: '10000',
      eventEdits: [
        { id: buyMore1Id, quantity: '5500' },
        { id: buyMore2Id, quantity: '2500' },
      ],
    });
    expect(repriced.statusCode).toBe(200);
    expect(repriced.json().holding).toMatchObject({
      maturityOn: null,
      summary: {
        quantity: '18000',
        currentMarketCents: 1980000,
        daysUntilMaturity: null,
        isMaturingSoonOrOverdue: false,
      },
    });

    const latestVersion = repriced.json().holding.version as number;

    expect(
      (await admin.patch(path, { version: latestVersion, firstBoughtOn: '2026-04-04' })).statusCode,
    ).toBe(400);
    expect(
      (await admin.patch(path, { version: latestVersion, firstBoughtOn: '2026-04-16' })).statusCode,
    ).toBe(400);
    expect(
      (await admin.patch(path, { version: latestVersion, maturityOn: '2026-04-08' })).statusCode,
    ).toBe(400);
    expect(
      (await admin.patch(path, {
        version: latestVersion,
        eventEdits: [
          { id: buyMore1Id, occurredOn: '2026-04-14' },
          { id: buyMore1Id, occurredOn: '2026-04-15' },
        ],
      })).statusCode,
    ).toBe(400);
    expect(
      (await admin.patch(path, {
        version: latestVersion,
        eventEdits: [{ id: initialRow.id, occurredOn: '2026-04-09' }],
      })).statusCode,
    ).toBe(400);
    expect(
      (await admin.patch(path, { version: latestVersion - 1, note: 'stale' })).statusCode,
    ).toBe(409);

    const accDetail = (await admin.get(`/api/accounts/${bankAccountId}`)).json().account;
    expect(
      (await admin.patch(`/api/accounts/${bankAccountId}`, { version: accDetail.version, archived: true })).statusCode,
    ).toBe(200);
    expect(
      (await admin.patch(path, { version: latestVersion, firstBoughtOn: '2026-04-09' })).statusCode,
    ).toBe(400);
    const qtyOnlyOnArchived = await admin.patch(path, {
      version: latestVersion,
      initialQuantity: '10500',
    });
    expect(qtyOnlyOnArchived.statusCode).toBe(200);
    expect(qtyOnlyOnArchived.json().summary).toMatchObject({
      quantity: '18500',
      currentMarketCents: 2035000,
    });

    const legacy = await admin.post('/api/holdings', {
      name: 'Legacy Index Fund',
      institutionId: bankId,
      type: 'fund',
      ownerUserId: adminUser.id,
      funding: 'historical',
      defaultAccountId: adminAccountId,
      initialAmount: '10000',
      firstBoughtOn: '2026-04-01',
    });
    expect(legacy.statusCode).toBe(201);
    const legacyId = legacy.json().holding.id as string;
    const legacyPath = `/api/holdings/${legacyId}`;

    const anchorVal = await admin.post(`${legacyPath}/events`, {
      type: 'valuation',
      occurredOn: '2026-04-15',
      quantity: '1000',
      unitPrice: '1.2000',
    });
    expect(anchorVal.statusCode).toBe(201);
    const anchorId = anchorVal.json().event.id as string;

    const postAnchorBuy = await admin.post(`${legacyPath}/events`, {
      type: 'buy_more',
      occurredOn: '2026-04-20',
      amount: '1250',
      quantity: '250',
      funding: 'historical',
    });
    expect(postAnchorBuy.statusCode).toBe(201);
    const postAnchorBuyId = postAnchorBuy.json().event.id as string;

    const laterNav = await admin.post(`${legacyPath}/events`, {
      type: 'valuation',
      occurredOn: '2026-05-01',
      unitPrice: '1.4000',
    });
    expect(laterNav.statusCode).toBe(201);
    expect(laterNav.json().summary).toMatchObject({ quantity: '1250', currentMarketCents: 175000 });

    const legacyDetail = (await admin.get(legacyPath)).json();
    const anchorEdited = await admin.patch(legacyPath, {
      version: legacyDetail.holding.version,
      eventEdits: [
        { id: anchorId, quantity: '1100' },
        { id: postAnchorBuyId, occurredOn: '2026-04-10', quantity: null },
      ],
    });
    expect(anchorEdited.statusCode).toBe(200);
    expect(anchorEdited.json().summary).toMatchObject({ quantity: '1100', currentMarketCents: 154000 });

    expect(
      (await admin.patch(legacyPath, {
        version: anchorEdited.json().holding.version,
        eventEdits: [{ id: anchorId, occurredOn: '2026-04-16', quantity: '1100' }],
      })).statusCode,
    ).toBe(400);

    const redeemFund = await admin.post('/api/holdings', {
      name: 'Partial Sale Fund',
      institutionId: bankId,
      type: 'fund',
      ownerUserId: adminUser.id,
      funding: 'historical',
      defaultAccountId: adminAccountId,
      initialAmount: '1000',
      initialQuantity: '100',
      firstBoughtOn: '2026-04-01',
    });
    const redeemFundId = redeemFund.json().holding.id as string;
    await admin.post(`/api/holdings/${redeemFundId}/events`, {
      type: 'redeem_part',
      occurredOn: '2026-04-10',
      amount: '400',
      quantity: '40',
      funding: 'historical',
    });
    const redeemDetail = (await admin.get(`/api/holdings/${redeemFundId}`)).json();
    expect(
      (await admin.patch(`/api/holdings/${redeemFundId}`, {
        version: redeemDetail.holding.version,
        initialQuantity: '30',
      })).statusCode,
    ).toBe(400);
  });

  it('backup script creates consistent VACUUM INTO snapshot and prunes backups older than 30 days', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-finance-backup-test-'));
    tempDirs.push(tempDir);
    const dbPath = path.join(tempDir, 'family-finance.db');
    const backupDir = path.join(tempDir, 'backups');

    const app = await makeApp(undefined, dbPath);
    const { admin, categories, adminAccountId } = await setupLedger(app);
    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;

    await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '88.88',
      categoryId: food.id,
      date: '2026-05-10',
      note: '热备验证',
    });

    // Plant an expired backup (35 days old) and a recent backup (5 days old)
    fs.mkdirSync(backupDir, { recursive: true });
    const expiredFile = path.join(backupDir, 'family-finance-20260401-030000.db');
    const recentFile = path.join(backupDir, 'family-finance-20260505-030000.db');
    fs.writeFileSync(expiredFile, 'old');
    fs.writeFileSync(recentFile, 'recent');

    const backupResult = runOnlineBackup({
      databasePath: dbPath,
      backupDir,
      retentionDays: 30,
      now: new Date('2026-05-10T04:00:00.000Z'),
    });

    expect(backupResult.integrityOk).toBe(true);
    expect(fs.existsSync(backupResult.backupPath)).toBe(true);
    expect(fs.existsSync(expiredFile)).toBe(false);
    expect(fs.existsSync(recentFile)).toBe(true);
    expect(backupResult.removedFiles).toEqual([expiredFile]);

    // Verify backed-up database contains the live WAL transaction
    const restoredDb = new Database(backupResult.backupPath, { readonly: true });
    try {
      const row = restoredDb
        .prepare('SELECT amount_cents, note FROM transactions WHERE note = ?')
        .get('热备验证') as { amount_cents: number; note: string } | undefined;
      expect(row).toEqual({ amount_cents: 8888, note: '热备验证' });
    } finally {
      restoredDb.close();
    }
  });
});
