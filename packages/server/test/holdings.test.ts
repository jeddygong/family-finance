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
import { createSessionClient, setupAdminAndMember } from './helpers/api-client';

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
    await admin.post('/api/setup', {
      familyName: 'Home', nickname: 'Alex', email: 'alex@example.com', password: 'Password123!',
      currency: 'GBP', institutionPreset: 'none',
    });
    expect((await admin.get('/api/institutions')).json().items).toEqual([]);
    const created = await admin.post('/api/institutions', { name: 'My Favourite Investment Bank' });
    const institutionId = created.json().institution.id;
    const draft = {
      name: 'Investment product with a longer name',
      institutionId,
      initialAmount: '12.34',
    };
    for (const type of HOLDING_TYPES) {
      const result = await admin.post('/api/holdings', { ...draft, type, maturityOn: '2027-01-01' });
      expect(result.statusCode).toBe(201);
      expect(result.json().holding).toMatchObject({
        type,
        maturityOn: type === 'fixed' ? '2027-01-01' : null,
        summary: { currentMarketCents: 1234 },
      });
    }
    expect((await admin.post('/api/holdings', { ...draft, type: 'unknown' })).statusCode).toBe(400);
  });

  it('Section 5.6 + TF10 + TF11: 6-step calculation, excess redeem blocked, settle/delete/restore, idempotency, and zero impact on daily/monthly ledger', async () => {
    const nowRef = { current: new Date('2026-05-10T04:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, categories, institutions } = await setupAdminAndMember(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;
    const alipay = institutions.find((i) => i.name === '支付宝')!;

    // Seed baseline daily transaction to verify TF11 isolation
    await admin.post('/api/transactions', {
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
      initialAmount: '10000.00',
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
      type: 'buy_more',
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
      type: 'buy_more',
      occurredOn: '2026-04-02',
      amount: '1000.00',
    });
    expect(step3Retry.statusCode).toBe(200);
    expect(step3Retry.json().event.id).toBe(step3Id);

    // Step 4: 2026-04-10 redeem_part 5,000.00
    const step4 = await admin.post(`/api/holdings/${holdingId}/events`, {
      type: 'redeem_part',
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
      type: 'redeem_part',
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
      type: 'redeem_all',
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
    const { admin, member, adminUser, memberUser, institutions } = await setupAdminAndMember(app);

    const cmb = institutions.find((i) => i.name === '招商银行')!;

    // 1) Fixed product maturing in 20 days (2026-05-30), owned by admin
    const fixedRes = await admin.post('/api/holdings', {
      name: '招行定期90天',
      institutionId: cmb.id,
      type: 'fixed',
      ownerUserId: adminUser.id,
      initialAmount: '50000.00',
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
      initialAmount: '20000.00',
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
      initialAmount: '3000.00',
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
      initialAmount: '100.00',
      firstBoughtOn: '2026-05-10',
    });
    expect((await admin.delete(`/api/institutions/${newInstId}`)).statusCode).toBe(400);

    await admin.delete(`/api/holdings/${tempHolding.json().holding.id}`);
    nowRef.current = new Date(nowRef.current.getTime() + 16_000);
    expect((await admin.delete(`/api/institutions/${newInstId}`)).statusCode).toBe(200);
  });

  it('backup script creates consistent VACUUM INTO snapshot and prunes backups older than 30 days', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-finance-backup-test-'));
    tempDirs.push(tempDir);
    const dbPath = path.join(tempDir, 'family-finance.db');
    const backupDir = path.join(tempDir, 'backups');

    const app = await makeApp(undefined, dbPath);
    const { admin, categories } = await setupAdminAndMember(app);
    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;

    await admin.post('/api/transactions', {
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
