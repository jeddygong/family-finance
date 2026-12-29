import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MESSAGES } from '@family-finance/shared';
import { createTestApp } from './helpers/create-test-app';
import { setupLedger } from './helpers/api-client';

describe('transactions & categories modules', () => {
  const apps: FastifyInstance[] = [];

  async function makeApp(nowRef?: { current: Date }) {
    const app = await createTestApp({
      now: nowRef ? () => nowRef.current : () => new Date('2026-05-10T06:30:45.000Z'),
    });
    apps.push(app);
    return app;
  }

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('shows the six latest entries across months and filters by creator before limiting', async () => {
    const { admin, member, memberUser, categories, adminAccountId, memberAccountId } = await setupLedger(await makeApp());
    const expense = { type: 'expense', amount: '5', categoryId: categories.find(c => c.type === 'expense')!.id };
    const path = '/api/transactions/recent';
    await member.post('/api/transactions', { accountId: memberAccountId, ...expense, date: '2026-04-01' });
    for (const day of ['05-02', '04-28', '04-29', '04-30', '05-01', '05-03', '05-04']) {
      await admin.post('/api/transactions', { accountId: adminAccountId, ...expense, date: '2026-' + day });
    }
    const recent = (await member.get(path)).json().items;
    expect(recent).toHaveLength(6);
    expect(recent[0].occurredOn).toBe('2026-05-04');
    expect(recent.at(-1).occurredOn).toBe('2026-04-29');
    expect((await admin.get(path + '?memberId=' + memberUser.id)).json().items)
      .toMatchObject([{ occurredOn: '2026-04-01' }]);
    await admin.delete('/api/transactions/' + recent[0].id);
    expect((await admin.get(path)).json().items[0].occurredOn).toBe('2026-05-03');
  });

  it('T1–T10: covers empty day, create, backdate, decimal amounts, invalid amounts, type change, date change preserving time, preset isolation, and month totals', async () => {
    const app = await makeApp();
    const { admin, categories, adminAccountId } = await setupLedger(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;
    const transport = categories.find((c) => c.type === 'expense' && c.name === '交通')!;
    const salary = categories.find((c) => c.type === 'income' && c.name === '工资')!;

    // T1: empty state
    const emptyDay = await admin.get('/api/transactions/day?date=2026-05-10');
    expect(emptyDay.statusCode).toBe(200);
    expect(emptyDay.json()).toMatchObject({
      date: '2026-05-10',
      today: '2026-05-10',
      totals: { income: 0, expense: 0, balance: 0 },
      items: [],
    });

    // T2: record today expense 28.00
    const tx1 = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '28.00',
      categoryId: food.id,
      date: '2026-05-10',
      note: '午饭',
    });
    expect(tx1.statusCode).toBe(201);
    expect(tx1.json().transaction.amountCents).toBe(2800);

    const dayAfterT2 = await admin.get('/api/transactions/day?date=2026-05-10');
    expect(dayAfterT2.json().totals).toEqual({ income: 0, expense: 2800, balance: -2800 });

    // T3 & T4: backdate yesterday transport 6.00 does not pollute today
    const tx2 = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '6.00',
      categoryId: transport.id,
      date: '2026-05-09',
    });
    expect(tx2.statusCode).toBe(201);

    expect((await admin.get('/api/transactions/day?date=2026-05-10')).json().totals).toEqual({
      income: 0,
      expense: 2800,
      balance: -2800,
    });
    expect((await admin.get('/api/transactions/day?date=2026-05-09')).json().totals).toEqual({
      income: 0,
      expense: 600,
      balance: -600,
    });

    // T5: 12.5 stored as 1250 cents
    const tx3 = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '12.5',
      categoryId: food.id,
      date: '2026-05-10',
    });
    expect(tx3.statusCode).toBe(201);
    expect(tx3.json().transaction.amountCents).toBe(1250);

    // T6: 5 invalid amounts rejected with exact MESSAGES
    const invalidCases = [
      { amount: '', expected: MESSAGES.amountRequired },
      { amount: '0', expected: MESSAGES.amountPositive },
      { amount: '-1', expected: MESSAGES.amountPositive },
      { amount: '1.001', expected: MESSAGES.amountScale },
      { amount: '100000000', expected: MESSAGES.amountMax },
    ];
    for (const testCase of invalidCases) {
      const bad = await admin.post('/api/transactions', {
        accountId: adminAccountId,
        type: 'expense',
        amount: testCase.amount,
        categoryId: food.id,
        date: '2026-05-10',
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().message).toBe(testCase.expected);
    }

    // T9: expense cannot use income category
    const wrongTypeCat = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '10.00',
      categoryId: salary.id,
      date: '2026-05-10',
    });
    expect(wrongTypeCat.statusCode).toBe(400);
    expect(wrongTypeCat.json().message).toBe(MESSAGES.categoryRequired);

    // T7: income 10,000.00 then change to expense
    const incomeRes = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'income',
      amount: '10000.00',
      categoryId: salary.id,
      date: '2026-05-01',
    });
    expect(incomeRes.statusCode).toBe(201);
    const incomeTx = incomeRes.json().transaction;

    const monthBeforeT7 = await admin.get('/api/transactions/month?month=2026-05');
    expect(monthBeforeT7.json().totals).toEqual({
      income: 1000000,
      expense: 4650,
      balance: 995350,
    });

    const switchedRes = await admin.patch(`/api/transactions/${incomeTx.id}`, {
      version: incomeTx.version,
      type: 'expense',
      categoryId: food.id,
    });
    expect(switchedRes.statusCode).toBe(200);
    expect(switchedRes.json().transaction.version).toBe(2);

    const monthAfterT7 = await admin.get('/api/transactions/month?month=2026-05');
    expect(monthAfterT7.json().totals).toEqual({
      income: 0,
      expense: 1004650,
      balance: -1004650,
    });

    // T8: changing date preserves original HH:mm:ss and updates cross-month totals
    const originalTime = switchedRes.json().transaction.occurredAt.slice(11, 19);
    const moveSameMonth = await admin.patch(`/api/transactions/${incomeTx.id}`, {
      version: 2,
      date: '2026-05-02',
    });
    expect(moveSameMonth.statusCode).toBe(200);
    expect(moveSameMonth.json().transaction.occurredAt).toBe(`2026-05-02T${originalTime}`);

    const movePrevMonth = await admin.patch(`/api/transactions/${incomeTx.id}`, {
      version: 3,
      date: '2026-04-28',
    });
    expect(movePrevMonth.statusCode).toBe(200);
    expect(movePrevMonth.json().transaction.occurredAt).toBe(`2026-04-28T${originalTime}`);

    // T10: cross-month totals and empty month 0
    expect((await admin.get('/api/transactions/month?month=2026-05')).json().totals).toEqual({
      income: 0,
      expense: 4650,
      balance: -4650,
    });
    expect((await admin.get('/api/transactions/month?month=2026-04')).json().totals).toEqual({
      income: 0,
      expense: 1000000,
      balance: -1000000,
    });
    expect((await admin.get('/api/transactions/month?month=2026-03')).json().totals).toEqual({
      income: 0,
      expense: 0,
      balance: 0,
    });
  });

  it('T12, T14, T15: soft delete & restore grace window, custom category lifecycle & expired purge, month breakdown & activeDates', async () => {
    const nowRef = { current: new Date('2026-05-10T06:00:00.000Z') };
    const app = await makeApp(nowRef);
    const { admin, categories, adminAccountId } = await setupLedger(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;
    const transport = categories.find((c) => c.type === 'expense' && c.name === '交通')!;

    // T14: create custom category "宠物", block duplicate, use it, disable it, verify edit preserves disabled category
    const createPet = await admin.post('/api/categories', { type: 'expense', name: '宠物' });
    expect(createPet.statusCode).toBe(201);
    const petCat = createPet.json().category;

    const dupPet = await admin.post('/api/categories', { type: 'expense', name: '宠物' });
    expect(dupPet.statusCode).toBe(400);
    expect(dupPet.json().message).toBe(MESSAGES.categoryDuplicated);

    const petTxRes = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '50.00',
      categoryId: petCat.id,
      date: '2026-05-05',
      note: '猫粮',
    });
    expect(petTxRes.statusCode).toBe(201);
    const petTx = petTxRes.json().transaction;

    // Cannot delete category while used
    expect((await admin.delete(`/api/categories/${petCat.id}`)).statusCode).toBe(400);

    // Disable custom category (preset cannot be disabled)
    expect((await admin.patch(`/api/categories/${food.id}`, { disabled: true })).statusCode).toBe(
      400,
    );
    const disablePet = await admin.patch(`/api/categories/${petCat.id}`, { disabled: true });
    expect(disablePet.statusCode).toBe(200);
    expect(disablePet.json().category.disabled).toBe(true);

    // New transaction cannot use disabled category
    const newWithDisabled = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '10.00',
      categoryId: petCat.id,
      date: '2026-05-10',
    });
    expect(newWithDisabled.statusCode).toBe(400);

    // Editing old transaction MAY preserve its already-disabled category
    const editOldWithDisabled = await admin.patch(`/api/transactions/${petTx.id}`, {
      version: petTx.version,
      note: '猫粮（更新）',
    });
    expect(editOldWithDisabled.statusCode).toBe(200);
    expect(editOldWithDisabled.json().transaction.categoryName).toBe('宠物');

    // T12: delete petTx -> within 15s restore succeeds -> delete again & wait 16s -> restore fails & category becomes deletable
    const del1 = await admin.delete(`/api/transactions/${petTx.id}`);
    expect(del1.statusCode).toBe(200);

    // Within grace period (5s), category is still considered used and restore succeeds
    nowRef.current = new Date(nowRef.current.getTime() + 5_000);
    expect((await admin.delete(`/api/categories/${petCat.id}`)).statusCode).toBe(400);

    const restore1 = await admin.post(`/api/transactions/${petTx.id}/restore`);
    expect(restore1.statusCode).toBe(200);
    expect(restore1.json().transaction.note).toBe('猫粮（更新）');

    // Delete again and advance beyond 15s grace window
    await admin.delete(`/api/transactions/${petTx.id}`);
    nowRef.current = new Date(nowRef.current.getTime() + 16_000);

    const expiredRestore = await admin.post(`/api/transactions/${petTx.id}/restore`);
    expect(expiredRestore.statusCode).toBe(400);

    // Now admin can delete the unused custom category (expired soft-deleted rows purged cleanly)
    const delCatOk = await admin.delete(`/api/categories/${petCat.id}`);
    expect(delCatOk.statusCode).toBe(200);

    // T15: month expense breakdown (餐饮 30.00, 交通 10.00 -> 75% and 25%) and activeDates
    await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '30.00',
      categoryId: food.id,
      date: '2026-05-03',
    });
    await admin.post('/api/transactions', {
      accountId: adminAccountId,
      type: 'expense',
      amount: '10.00',
      categoryId: transport.id,
      date: '2026-05-08',
    });

    const monthRes = await admin.get('/api/transactions/month?month=2026-05');
    expect(monthRes.statusCode).toBe(200);
    expect(monthRes.json().expenseBreakdown).toEqual({
      total: 4000,
      rows: [
        { id: food.id, name: '餐饮', cents: 3000, percent: 75 },
        { id: transport.id, name: '交通', cents: 1000, percent: 25 },
      ],
    });
    expect(monthRes.json().activeDates).toEqual(['2026-05-03', '2026-05-08']);
  });

  it('TF3, TF5, TF6, TF7: member isolation 403, optimistic locking 409, UUID idempotency, and member filtering', async () => {
    const app = await makeApp();
    const { admin, member, adminUser, memberUser, categories, adminAccountId, memberAccountId } = await setupLedger(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;

    // TF6: client UUID idempotency
    const clientTxId = randomUUID();
    const firstCreate = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      id: clientTxId,
      type: 'expense',
      amount: '30.00',
      categoryId: food.id,
      date: '2026-05-10',
      note: '幂等测试',
    });
    expect(firstCreate.statusCode).toBe(201);

    const retryCreate = await admin.post('/api/transactions', {
      accountId: adminAccountId,
      id: clientTxId,
      type: 'expense',
      amount: '30.00',
      categoryId: food.id,
      date: '2026-05-10',
      note: '幂等测试',
    });
    expect(retryCreate.statusCode).toBe(200);
    expect(retryCreate.json().transaction.id).toBe(clientTxId);

    // Different member reusing the same UUID gets 409
    const collisionRes = await member.post('/api/transactions', {
      accountId: memberAccountId,
      id: clientTxId,
      type: 'expense',
      amount: '10.00',
      categoryId: food.id,
      date: '2026-05-10',
    });
    expect(collisionRes.statusCode).toBe(409);

    // TF3: member sees admin's record with canEdit=false and gets 403 on PATCH/DELETE
    const memberDayView = await member.get('/api/transactions/day?date=2026-05-10');
    expect(memberDayView.json().items).toHaveLength(1);
    expect(memberDayView.json().items[0]).toMatchObject({
      createdByNickname: '爸爸',
      canEdit: false,
    });

    const memberPatchAdmin = await member.patch(`/api/transactions/${clientTxId}`, {
      version: 1,
      amount: '1.00',
    });
    expect(memberPatchAdmin.statusCode).toBe(403);

    const memberDeleteAdmin = await member.delete(`/api/transactions/${clientTxId}`);
    expect(memberDeleteAdmin.statusCode).toBe(403);

    // Member creates own transaction ¥20.00 -> TF5 optimistic lock conflict between admin and member
    const memberTxRes = await member.post('/api/transactions', {
      accountId: memberAccountId,
      type: 'expense',
      amount: '20.00',
      categoryId: food.id,
      date: '2026-05-10',
    });
    expect(memberTxRes.statusCode).toBe(201);
    const memberTx = memberTxRes.json().transaction;

    // Both read version 1; admin saves first -> succeeds (version becomes 2)
    const adminEdit = await admin.patch(`/api/transactions/${memberTx.id}`, {
      version: 1,
      note: '管理员先改',
    });
    expect(adminEdit.statusCode).toBe(200);
    expect(adminEdit.json().transaction.version).toBe(2);

    // Member saves with stale version 1 -> 409 VERSION_CONFLICT
    const memberStaleEdit = await member.patch(`/api/transactions/${memberTx.id}`, {
      version: 1,
      note: '成员后改',
    });
    expect(memberStaleEdit.statusCode).toBe(409);
    expect(memberStaleEdit.json().code).toBe('VERSION_CONFLICT');
    expect(memberStaleEdit.json().message).toBe(MESSAGES.versionConflict);

    // TF7: member filtering on day & month endpoints
    const allDay = await admin.get('/api/transactions/day?date=2026-05-10');
    expect(allDay.json().totals.expense).toBe(5000);

    const memberOnlyDay = await admin.get(
      `/api/transactions/day?date=2026-05-10&memberId=${memberUser.id}`,
    );
    expect(memberOnlyDay.json().totals.expense).toBe(2000);
    expect(memberOnlyDay.json().items).toHaveLength(1);
    expect(memberOnlyDay.json().items[0].createdBy).toBe(memberUser.id);

    const adminOnlyMonth = await member.get(
      `/api/transactions/month?month=2026-05&memberId=${adminUser.id}`,
    );
    expect(adminOnlyMonth.json().totals.expense).toBe(3000);

    const memberOnlyMonth = await member.get(
      `/api/transactions/month?month=2026-05&memberId=${memberUser.id}`,
    );
    expect(memberOnlyMonth.json().totals.expense).toBe(2000);
  });
});
