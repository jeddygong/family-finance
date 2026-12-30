import { randomUUID } from 'node:crypto';
import type { AccountType, AccountView, CurrencyCode, WealthOverview } from '@family-finance/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionClient, setupAdminAndMember } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const path = '/api/accounts';
const ledger = '/api/transactions';

describe('household accounts', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  async function setup(currency: CurrencyCode = 'CNY') {
    app = await createTestApp({ now: () => new Date('2026-05-10T18:00:00.000Z') });
    const context = await setupAdminAndMember(app, { currency, institutionPreset: 'CN' });
    const { admin, adminUser, categories } = context;
    const expense = { type: 'expense', categoryId: categories.find((c) => c.type === 'expense')!.id };
    const income = { type: 'income', categoryId: categories.find((c) => c.type === 'income')!.id };
    const accounts = async () => (await admin.get(path)).json().items as AccountView[];
    const wealth = async (memberId?: string) =>
      (await admin.get(path + '/wealth' + (memberId ? '?memberId=' + memberId : ''))).json() as WealthOverview;
    async function create(name: string, type: AccountType, openingAmount: string, ownerUserId = adminUser.id) {
      const response = await admin.post(path, { name, type, openingAmount, ownerUserId, openedOn: '2026-04-01' });
      expect(response.statusCode, response.body).toBe(201);
      return (await accounts()).find((a) => a.name === name && a.ownerUserId === ownerUserId)!;
    }
    return { ...context, expense, income, accounts, wealth, create };
  }

  it('edits the opening date with the account version and recalculates month-end balances', async () => {
    const { admin, member, create, wealth, today, expense, income } = await setup();
    const bank = await create('Bank', 'bank', '100');
    const url = path + '/' + bank.id;
    expect((await member.patch(url, { version: 1, openedOn: today })).statusCode).toBe(403);
    for (const openedOn of ['', '2026-02-30', '2026-05-12']) {
      expect((await admin.patch(url, { version: 1, openedOn })).statusCode).toBe(400);
    }
    const openedOn = '2026-03-15';
    expect((await admin.patch(url, { version: 1, openedOn, name: 'Savings' })).statusCode).toBe(200);
    expect((await admin.patch(url, { version: 1, openedOn: today })).statusCode).toBe(409);
    expect((await admin.get(path + '/options')).json().items).toMatchObject([{ name: 'Savings', openedOn }]);
    const entry = await admin.post(ledger, { ...expense, accountId: bank.id, amount: '5', date: '2026-03-20' });
    expect(entry.statusCode).toBe(201);
    expect((await admin.post(ledger, { ...income, accountId: bank.id, amount: '1', date: today })).statusCode).toBe(201);
    expect((await wealth()).history).toMatchObject([
      { date: '2026-03-31', netWorthCents: 9500 },
      { date: '2026-04-30', netWorthCents: 9500 },
      { date: today, netWorthCents: 9600 },
    ]);
    const rejected = await admin.patch(url, { version: 4, name: 'Changed', openedOn: '2026-03-21' });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().fieldErrors).toMatchObject([{ field: 'openedOn' }]);
    expect((await admin.get(url)).json().account).toMatchObject({
      version: 4, name: 'Savings', openedOn, openingCents: 10000, balanceCents: 9600,
    });
    const transaction = ledger + '/' + entry.json().transaction.id;
    expect((await admin.delete(transaction)).statusCode).toBe(200);
    expect((await admin.patch(url, { version: 5, openedOn: today })).statusCode).toBe(200);
    expect((await admin.post(transaction + '/restore')).statusCode).toBe(400);
    expect((await wealth()).history).toMatchObject([{ date: today, netWorthCents: 10100 }]);
  });

  it('allows the date of the first transfer, adjustment or investment but never a later day', async () => {
    const { admin, create, institutions } = await setup();
    const from = await create('Bank', 'bank', '100');
    const to = await create('Cash', 'cash', '0');
    const asset = await create('Car', 'asset', '200');
    const wallet = await create('Wallet', 'wallet', '100');
    const first = '2026-04-20';
    expect((await admin.post(path + '/transfers', {
      fromAccountId: from.id, toAccountId: to.id, fromVersion: 1, toVersion: 1, amount: '5', occurredOn: first,
    })).statusCode).toBe(201);
    expect((await admin.post(path + '/' + asset.id + '/adjustments', {
      version: 1, amount: '10', occurredOn: first,
    })).statusCode).toBe(201);
    const buy = await admin.post('/api/holdings', {
      name: 'Fund', type: 'fund', institutionId: institutions[0]!.id, accountId: wallet.id,
      firstBoughtOn: first, initialAmount: '30',
    });
    expect(buy.statusCode).toBe(201);
    for (const { id } of [from, to, asset, wallet]) {
      const url = path + '/' + id;
      const before = (await admin.get(url)).json();
      expect((await admin.patch(url, { version: 2, openedOn: '2026-04-21' })).statusCode).toBe(400);
      expect((await admin.patch(url, { version: 2, openedOn: first })).statusCode).toBe(200);
      expect((await admin.get(url)).json()).toEqual({
        ...before, account: { ...before.account, openedOn: first, version: 3 },
      });
    }
    expect((await admin.delete('/api/holdings/' + buy.json().holding.id)).statusCode).toBe(200);
    expect((await admin.patch(path + '/' + wallet.id, { version: 4, openedOn: '2026-04-21' })).statusCode).toBe(200);
  });

  it('requires an account for every new income and expense before changing the ledger or balances', async () => {
    const { admin, expense, income, create, wealth } = await setup();
    const account = await create('Bank', 'bank', '0');
    for (const draft of [income, expense]) {
      for (const accountId of [undefined, null, '', '  ']) {
        const response = await admin.post(ledger, { ...draft, amount: '10', accountId });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          code: 'VALIDATION_ERROR',
          fieldErrors: [{ field: 'accountId', message: '请选择关联账户' }],
        });
      }
    }
    expect((await admin.get(ledger + '/day')).json().items).toEqual([]);
    expect((await wealth()).accounts[0]).toMatchObject({ balanceCents: 0, version: 1 });
    expect((await admin.post(ledger, { ...income, amount: '10', accountId: account.id })).statusCode).toBe(201);
    expect((await wealth()).current.totalAssetsCents).toBe(1000);
    expect((await admin.post(ledger, { ...expense, amount: '3', accountId: account.id })).statusCode).toBe(201);
    expect((await wealth()).current.totalAssetsCents).toBe(700);
  });

  it('derives month-end wealth from owned accounts and holdings without treating old ledger savings as cash', async () => {
    const { admin, adminUser, memberUser, institutions, wealth, create, today } = await setup();
    expect(today).toBe('2026-05-11'); // family time zone
    const legacy = await admin.post(ledger + '/import/csv', {
      csv: '日期,时间,类型,分类,金额,备注,记录编号\n2026-05-11,12:00:00,收入,工资,5000.00,,legacy-income',
    });
    expect(legacy.json().importedCount).toBe(1);
    const edit = await admin.patch(ledger + '/legacy-income', { version: 1, note: 'Legacy' });
    expect(edit.json().transaction).toMatchObject({ accountId: null, note: 'Legacy' });
    expect((await admin.get(ledger + '/day')).json().totals.income).toBe(500_000);
    expect((await wealth()).current.netWorthCents).toBe(0);

    const bank = await create('Bank', 'bank', '1,200');
    await create('Car', 'asset', '600');
    await create('Card', 'credit', '200', memberUser.id);
    const wallet = await create('Wallet', 'wallet', '0', memberUser.id);
    const holding = await admin.post('/api/holdings', {
      name: 'Fund', type: 'fund', institutionId: institutions[0]!.id, funding: 'historical', initialAmount: '100',
      firstBoughtOn: '2026-03-16', ownerUserId: memberUser.id, defaultAccountId: wallet.id,
    });
    expect(holding.statusCode).toBe(201);
    const product = '/api/holdings/' + holding.json().holding.id;
    expect((await admin.post(product + '/events', {
      type: 'valuation', occurredOn: '2026-04-30', amount: '125',
    })).statusCode).toBe(201);
    const change = await admin.post(path + '/' + bank.id + '/adjustments', {
      amount: '-0.01', version: 1, occurredOn: '2026-04-21', note: 'Reconcile',
    });
    expect(change.statusCode).toBe(201);
    const full = await wealth();
    expect(full.history).toMatchObject([
      { date: '2026-03-31', netWorthCents: 10_000 },
      { date: '2026-04-30', netWorthCents: 172_499 },
      { date: today, netWorthCents: 172_499 },
    ]);
    expect(full.current).toMatchObject({
      liquidCents: 119_999, otherAssetsCents: 60_000, holdingsCents: 12_500,
      totalAssetsCents: 192_499, liabilitiesCents: 20_000,
    });
    expect((await wealth(adminUser.id)).current.netWorthCents).toBe(179_999);
    const memberOnly = await wealth(memberUser.id);
    expect(memberOnly.current.netWorthCents).toBe(-7_500);
    expect(memberOnly.accounts).toMatchObject([
      { name: 'Card', ownerUserId: memberUser.id },
      { name: 'Wallet', ownerUserId: memberUser.id, balanceCents: 0 },
    ]);

    expect((await admin.delete(product)).statusCode).toBe(200);
    expect((await wealth()).current.holdingsCents).toBe(0);
    expect((await admin.post(product + '/restore')).statusCode).toBe(200);
    expect((await wealth()).current.holdingsCents).toBe(12_500);
  });

  it('moves money atomically, checks both versions and permissions, and keeps transfers out of cash flow', async () => {
    const { admin, member, adminUser, memberUser, create, wealth, today } = await setup();
    const bank = await create('Bank', 'bank', '500', memberUser.id);
    const loan = await create('Loan', 'loan', '100');
    const options = (await member.get(path + '/options')).json().items;
    expect(options).toEqual([{
      id: bank.id, name: 'Bank', type: 'bank', ownerUserId: memberUser.id,
      openedOn: bank.openedOn, ownerNickname: bank.ownerNickname,
    }]);
    expect((await admin.get(path + '/options')).json().items).toHaveLength(2);
    const from = path + '/' + bank.id;
    const to = path + '/' + loan.id;
    const payload = {
      fromAccountId: bank.id, toAccountId: loan.id, fromVersion: 1, toVersion: 1,
      amount: '50.25', occurredOn: today, note: 'Payment',
    };
    const url = path + '/transfers';
    expect((await member.post(url, payload)).statusCode).toBe(403);
    expect((await admin.post(url, { ...payload, toVersion: 2 })).statusCode).toBe(409);
    for (const invalid of [
      { toAccountId: bank.id }, { occurredOn: '2026-03-31' }, { occurredOn: '2026-05-12' },
      { amount: '0' }, { amount: '-1' }, { amount: '1.123' },
    ]) {
      expect((await admin.post(url, { ...payload, ...invalid })).statusCode).toBe(400);
    }
    expect((await admin.get(from)).json()).toMatchObject({
      account: { version: 1, balanceCents: 50_000 }, items: [],
    });
    expect((await admin.post(url, payload)).statusCode).toBe(201);
    expect((await admin.post(url, payload)).statusCode).toBe(409);
    expect((await member.get(from)).json()).toMatchObject({
      account: { version: 2, balanceCents: 44_975, canEdit: true },
      items: [{ type: 'transfer', counterparty: 'Loan', amountCents: -5025 }],
    });
    expect((await member.get(to)).json()).toMatchObject({
      account: { version: 2, balanceCents: -4975, canEdit: false },
      items: [{ type: 'transfer', counterparty: 'Bank', amountCents: 5025 }],
    });
    expect((await wealth()).current.netWorthCents).toBe(40_000);
    expect((await wealth(memberUser.id)).current.netWorthCents).toBe(44_975);
    expect((await wealth(adminUser.id)).current.netWorthCents).toBe(-4975);
    expect((await admin.get(ledger + '/month')).json().totals).toEqual({ income: 0, expense: 0, balance: 0 });
  });

  it('links, reassigns, edits, deletes, restores and unlinks transactions once, preserving old PATCH semantics', async () => {
    const { admin, member, memberUser, create, expense, income, wealth } = await setup();
    const cash = await create('Cash', 'cash', '15', memberUser.id);
    const wallet = await create('Wallet', 'wallet', '0', memberUser.id);
    const other = await create('Bank', 'bank', '0');
    const body = { id: randomUUID(), ...expense, accountId: cash.id, amount: '5', date: '2026-04-15' };
    const created = await member.post(ledger, body);
    expect(created.json().transaction).toMatchObject({ accountId: cash.id, accountName: 'Cash' });
    expect((await member.post(ledger, body)).statusCode).toBe(200);
    const entry = ledger + '/' + body.id;
    const cashDetail = async () => (await admin.get(path + '/' + cash.id)).json();
    const walletDetail = async () => (await admin.get(path + '/' + wallet.id)).json();
    expect((await cashDetail()).account).toMatchObject({ version: 2, balanceCents: 1000 });
    expect((await member.patch(entry, { version: 1, accountId: other.id })).statusCode).toBe(403);
    expect((await member.patch(entry, { version: 1, date: '2026-03-31' })).statusCode).toBe(400);
    expect((await member.patch(entry, { version: 1, amount: '20' })).json().transaction.accountId).toBe(cash.id);
    expect((await member.patch(entry, { version: 1, accountId: wallet.id })).statusCode).toBe(409);
    expect(await cashDetail()).toMatchObject({
      account: { version: 3, balanceCents: -500 }, items: [{ type: 'expense', amountCents: -2000 }],
    });
    expect((await walletDetail()).account.version).toBe(1);
    expect((await wealth()).history[0]).toMatchObject({ date: '2026-04-30', liabilitiesCents: 500 });
    expect((await member.patch(entry, {
      version: 2, accountId: wallet.id, date: '2026-05-04', ...income,
    })).statusCode).toBe(200);
    expect(await cashDetail()).toMatchObject({ account: { version: 4, balanceCents: 1500 }, items: [] });
    expect((await walletDetail()).account).toMatchObject({ version: 2, balanceCents: 2000 });
    expect((await wealth()).history[0]).toMatchObject({ date: '2026-04-30', liabilitiesCents: 0 });

    expect((await admin.post(ledger, { ...expense, amount: '70', accountId: other.id })).statusCode).toBe(201);
    const month = ledger + '/month?memberId=' + memberUser.id;
    expect((await admin.get(month)).json()).not.toHaveProperty('items');
    expect((await admin.get(month + '&includeItems=true')).json()).toMatchObject({
      items: [{ id: body.id, type: 'income', accountName: 'Wallet' }],
      totals: { income: 2000, expense: 0 },
    });
    expect((await member.delete(entry)).statusCode).toBe(200);
    expect((await walletDetail()).account).toMatchObject({ version: 3, balanceCents: 0 });
    expect((await member.post(entry + '/restore')).statusCode).toBe(200);
    expect((await member.post(entry + '/restore')).statusCode).toBe(200);
    expect((await walletDetail()).account).toMatchObject({ version: 4, balanceCents: 2000 });
    expect((await member.patch(entry, { version: 3, accountId: null })).statusCode).toBe(200);
    expect((await walletDetail()).account).toMatchObject({ version: 5, balanceCents: 0 });
    expect((await wealth(memberUser.id)).current.netWorthCents).toBe(1500);
    expect((await wealth()).current.netWorthCents).toBe(-5500);
  });

  it('prevents indirect changes to archived or other members’ accounts through old transaction links', async () => {
    const { admin, member, memberUser, expense, create, today } = await setup();
    const cash = await create('Cash', 'cash', '10');
    const wallet = await create('Wallet', 'wallet', '10', memberUser.id);
    const url = path + '/' + cash.id;
    const created = await member.post(ledger, { ...expense, amount: '10', accountId: wallet.id });
    const entry = ledger + '/' + created.json().transaction.id;
    expect((await admin.patch(url, { version: 1, archived: true })).statusCode).toBe(400);
    expect((await admin.patch(entry, { version: 1, accountId: cash.id })).statusCode).toBe(200);
    expect((await member.get(ledger + '/day')).json().items[0].canEdit).toBe(false);
    expect((await member.patch(entry, { version: 2, accountId: null })).statusCode).toBe(403);
    expect((await member.delete(entry)).statusCode).toBe(403);
    expect((await admin.patch(url, { version: 2, archived: true })).statusCode).toBe(200);
    expect((await admin.patch(url, { version: 3, openedOn: '2026-03-31' })).statusCode).toBe(400);
    expect((await admin.patch(entry, { version: 2, accountId: null })).statusCode).toBe(400);
    expect((await admin.delete(entry)).statusCode).toBe(400);
    expect((await admin.post(url + '/adjustments', {
      version: 3, amount: '1', occurredOn: today,
    })).statusCode).toBe(400);
    expect((await admin.patch(url, { version: 3, archived: false })).statusCode).toBe(200);
    expect((await admin.delete(entry)).statusCode).toBe(200);
    expect((await admin.get(url)).json().account).toMatchObject({ version: 5, balanceCents: 1000 });
  });

  it('validates precision, ownership, family dates and account names, and serializes concurrent balance changes', async () => {
    const { admin, adminUser, member, memberUser, accounts, today, expense } = await setup('JPY');
    const body = { name: 'Bank', type: 'bank', openingAmount: '100', ownerUserId: adminUser.id, openedOn: today };
    const anonymous = createSessionClient(app);
    expect((await anonymous.get(path + '/wealth')).statusCode).toBe(401);
    expect((await anonymous.post(path, body)).statusCode).toBe(401);
    expect((await member.post(path, body)).statusCode).toBe(403);
    for (const invalid of [
      { openingAmount: '0.01' }, { openingAmount: '-1' }, { ownerUserId: 'missing' }, { type: 'holding' },
      { openedOn: '2026-05-12' }, { openedOn: '2026-02-30' }, { name: '  ' }, { name: 'a'.repeat(33) },
    ]) {
      expect((await admin.post(path, { ...body, ...invalid })).statusCode).toBe(400);
    }
    expect((await admin.post(path, body)).statusCode).toBe(201);
    expect((await admin.post(path, body)).statusCode).toBe(400);
    const account = (await accounts())[0]!;
    const url = path + '/' + account.id;
    const adjustment = { amount: '-1', occurredOn: today, version: 1 };
    expect((await member.patch(url, { version: 1, name: 'Renamed' })).statusCode).toBe(403);
    expect((await member.post(url + '/adjustments', adjustment)).statusCode).toBe(403);
    expect((await member.post(ledger, { ...expense, amount: '5', accountId: account.id })).statusCode).toBe(403);
    expect((await admin.post(ledger, { ...expense, amount: '5', accountId: 'missing' })).statusCode).toBe(404);
    expect((await admin.post(url + '/adjustments', { ...adjustment, amount: '-0.01' })).statusCode).toBe(400);
    const results = await Promise.all([
      admin.post(url + '/adjustments', adjustment),
      admin.post(url + '/adjustments', adjustment),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect((await admin.patch(url, { version: 2, name: 'Renamed' })).statusCode).toBe(200);
    expect((await admin.patch(url, { version: 3, ownerUserId: memberUser.id })).statusCode).toBe(400);
    expect((await accounts())[0]).toMatchObject({ name: 'Renamed', balanceCents: 9900, version: 3 });
  });
});
