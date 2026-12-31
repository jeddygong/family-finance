import { randomUUID } from 'node:crypto';
import type { AccountHistoryItem, AccountListItem, AccountType, AccountView, LinkedHolding, WealthOverview } from '@family-finance/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { setupAdminAndMember } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const accounts = '/api/accounts';
const holdings = '/api/holdings';

describe('holding cash flows', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  async function setup(now = () => new Date('2026-05-10T04:00:00Z')) {
    app = await createTestApp({ now });
    const family = await setupAdminAndMember(app);
    const { admin, adminUser, institutions } = family;
    const list = async () => (await admin.get(accounts)).json().items as AccountListItem[];
    const wealth = async (memberId?: string) =>
      (await admin.get(accounts + '/wealth' + (memberId ? '?memberId=' + memberId : ''))).json() as WealthOverview;
    const detail = async (id: string) => (await admin.get(accounts + '/' + id)).json() as {
      account: AccountView; items: AccountHistoryItem[]; linkedHoldings: LinkedHolding[];
    };
    async function open(name: string, type: AccountType, openingAmount: string, ownerUserId = adminUser.id) {
      const response = await admin.post(accounts, { name, type, ownerUserId, openingAmount, openedOn: '2026-04-01' });
      expect(response.statusCode, response.body).toBe(201);
      return (await list()).find(a => a.name === name)!.id;
    }
    const bank = await open('Bank', 'bank', '1000');
    const draft = {
      id: randomUUID(), name: 'Index', type: 'fund', institutionId: institutions[0]!.id,
      firstBoughtOn: '2026-04-15', initialAmount: '300', accountId: bank,
    };
    async function create(payload: object) {
      const response = await admin.post(holdings, payload);
      expect(response.statusCode, response.body).toBe(201);
      const { holding, events, summary } = response.json();
      const path = holdings + '/' + holding.id;
      const changes = path + '/events';
      async function append(entry: object) {
        const added = await admin.post(changes, entry);
        expect(added.statusCode, added.body).toBe(201);
        return added.json();
      }
      return { holding, events, summary, path, changes, append };
    }
    return { ...family, bank, draft, list, detail, wealth, open, create };
  }

  it('scopes totals, groups, alerts, redemptions and history to the owner even for entries made by an admin', async () => {
    const { admin, adminUser, memberUser, draft, open, create } = await setup();
    const account = await open('Wallet', 'wallet', '0', memberUser.id);
    await create(draft);
    const backfill = {
      ...draft, funding: 'historical', defaultAccountId: account, accountId: null, ownerUserId: memberUser.id,
      firstBoughtOn: '2026-03-01', initialAmount: '50',
    };
    const current = await create({ ...backfill, id: randomUUID(), name: 'Member' });
    await current.append({ type: 'buy_more', amount: '10', funding: 'historical' });
    const closed = await create({ ...backfill, id: randomUUID(), name: 'Redeemed' });
    await closed.append({ type: 'redeem_all', amount: '51', funding: 'historical' });
    const query = '?memberId=' + memberUser.id;
    const result = (await admin.get(holdings + query)).json();
    expect(result).toMatchObject({
      totals: { totalMarketCents: 6000, totalGainCents: 0 },
      groups: [{ subtotalMarketCents: 6000, items: [{ id: current.holding.id, summary: { hasBuyMore: true } }] }],
      attention: { staleValuation: [{ id: current.holding.id }] },
      settled: [{ id: closed.holding.id }],
    });
    const performance = (await admin.get(holdings + '/performance' + query)).json();
    expect(performance.items.map((row: { holdingId: string }) => row.holdingId).sort())
      .toEqual([current.holding.id, closed.holding.id].sort());
    expect((await admin.get(holdings + '?memberId=' + adminUser.id)).json()).toMatchObject({
      totals: { totalMarketCents: 30000 }, attention: { staleValuation: [] }, settled: [],
    });
    expect((await admin.get(holdings)).json().totals.totalMarketCents).toBe(36000);
  });

  it('records a missing close and daily result together, then replaces the result without moving cash', async () => {
    const { admin, member, draft, bank, detail, today, create } = await setup();
    const { path, append } = await create(draft);
    await append({ type: 'buy_more', amount: '50', fee: '1', accountId: bank });
    await append({ type: 'redeem_part', amount: '20', fee: '0.5', accountId: bank });
    await append({ type: 'dividend', amount: '4', fee: '0.5', accountId: bank });
    const before = await detail(bank);
    const read = async () => (await admin.get(path)).json();
    const url = path + '/daily-gain';
    const record = (payload: object) => admin.request({ method: 'PUT', url, payload });
    const original = await read();
    const data = { today, version: original.holding.version, gain: '-2.75' };
    expect((await member.request({ method: 'PUT', url, payload: data })).statusCode).toBe(403);
    expect((await record(data)).statusCode).toBe(400);
    expect((await record({ ...data, previousValue: '310', gain: '-1000' })).statusCode).toBe(400);
    expect((await record({ ...data, today: '2026-05-09' })).statusCode).toBe(409);
    expect((await read()).events).toEqual(original.events);
    const saved = await record({ ...data, previousValue: '310' });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().summary).toMatchObject({ dailyGainCents: -275, currentMarketCents: 33525 });
    expect((await record({ ...data, previousValue: '310' })).statusCode).toBe(409);
    const updated = await read();
    expect(updated.events).toHaveLength(original.events.length + 2);
    const changed = await record({ today, version: updated.holding.version, gain: '+1.20' });
    expect(changed.json().summary).toMatchObject({ dailyGainCents: 120, currentMarketCents: 33920 });
    const final = await read();
    expect(final.events).toHaveLength(updated.events.length);
    expect(final.events[0].id).toBe(updated.events[0].id);
    expect(await detail(bank)).toMatchObject({ account: before.account, items: before.items });
  });

  it('keeps first-day, settled and NAV history intact during daily updates', async () => {
    const { admin, draft, today, create } = await setup();
    const { path, append } = await create({ ...draft, firstBoughtOn: '2026-05-09', initialQuantity: '30' });
    const record = async (target: string, gain: string) => {
      const { holding } = (await admin.get(target)).json();
      return admin.request({ method: 'PUT', url: target + '/daily-gain', payload: { today, gain, version: holding.version } });
    };
    await append({ type: 'valuation', unitPrice: '10.1' });
    const result = await record(path, '0');
    expect(result.json().summary).toMatchObject({ dailyGainCents: 0, currentMarketCents: 30000, quantity: '30' });
    expect((await admin.get(path)).json().events[1].unitPrice).toBe('10.1');
    await append({ type: 'redeem_all', amount: '300', accountId: draft.accountId });
    expect((await record(path, '1')).statusCode).toBe(400);
    const fresh = await create({ ...draft, id: randomUUID(), firstBoughtOn: today });
    expect((await record(fresh.path, '1')).statusCode).toBe(400);
  });

  it('requires a default account when creating an existing holding, without posting cash', async () => {
    const { admin, draft, bank, detail, create } = await setup();
    const entry = { ...draft, accountId: null, funding: 'historical' };
    const before = await detail(bank);
    for (const defaultAccountId of [undefined, null, '', '  ']) {
      const rejected = await admin.post(holdings, { ...entry, defaultAccountId });
      expect(rejected.statusCode).toBe(400);
      expect(rejected.json().fieldErrors).toContainEqual({
        field: 'defaultAccountId', message: '请选择默认资金账户',
      });
    }
    expect(await detail(bank)).toEqual(before);
    const { events, append } = await create({ ...entry, defaultAccountId: bank });
    expect(events[0].accountId).toBeNull();
    await append({ type: 'buy_more', funding: 'historical', amount: '5' });
    expect(await detail(bank)).toMatchObject({ account: before.account, items: [] });
  });

  it('sums open positions by default account ID without mixing names or balances', async () => {
    const { admin, bank, draft, memberUser, list, detail, create, wealth } = await setup();
    const response = await admin.post(accounts, {
      name: 'Bank', type: 'bank', openedOn: '2026-04-01', ownerUserId: memberUser.id, openingAmount: '0',
    });
    expect(response.statusCode).toBe(201);
    const otherBank = (await list()).find(item => item.ownerUserId === memberUser.id)!;
    await create(draft);
    const backfill = { ...draft, funding: 'historical', accountId: null, initialAmount: '100' };
    await create({ ...backfill, id: randomUUID(), name: 'Saved', defaultAccountId: bank, initialValuation: '125.63' });
    await create({
      ...backfill, id: randomUUID(), name: 'Other', defaultAccountId: otherBank.id, ownerUserId: memberUser.id,
    });
    const rows = await list();
    expect(rows.find(a => a.id === bank)).toMatchObject({ balanceCents: 70000, linkedMarketCents: 42563 });
    expect(rows.find(a => a.id === otherBank.id)).toMatchObject({ balanceCents: 0, linkedMarketCents: 10000 });
    expect((await detail(bank)).linkedHoldings).toHaveLength(2);
    expect((await wealth()).current).toMatchObject({ holdingsCents: 52563, totalAssetsCents: 122563 });
  });

  it('links a backfilled holding independently of payments and moves or clears the link without moving money', async () => {
    const { admin, bank, draft, open, detail, create, wealth, list } = await setup();
    const wallet = await open('Wallet', 'wallet', '0');
    const entry = {
      ...draft, funding: 'historical', accountId: null, firstBoughtOn: '2026-03-01', defaultAccountId: bank,
    };
    const { holding, path, events, append } = await create(entry);
    const link = { defaultAccountId: bank, defaultAccountName: 'Bank', defaultAccountArchived: false };
    expect(holding).toMatchObject(link);
    expect(events).toMatchObject([{ type: 'buy_initial', accountId: null }]);
    expect((await admin.post(holdings, entry)).statusCode).toBe(200);
    expect((await admin.post(holdings, { ...entry, defaultAccountId: wallet })).statusCode).toBe(409);
    await append({ type: 'dividend', amount: '5', accountId: wallet });
    const row = {
      id: draft.id, name: draft.name, institutionName: holding.institutionName, marketCents: 30000, cumulativeGainCents: 500,
    };
    expect((await admin.get(holdings)).json().groups[0].items[0]).toMatchObject(link);
    expect(await detail(bank)).toMatchObject({ items: [], linkedHoldings: [row], account: { balanceCents: 100000 } });
    const paid = await detail(wallet);
    expect(paid).toMatchObject({ items: [{ type: 'dividend', amountCents: 500 }], linkedHoldings: [] });
    const history = (await wealth()).history;
    expect(history.at(-1)?.totalAssetsCents).toBe(130500);
    const version = (await admin.get(path)).json().holding.version;
    const moved = await admin.patch(path, { version, defaultAccountId: wallet });
    expect(moved.json().holding).toMatchObject({ defaultAccountId: wallet, defaultAccountName: 'Wallet' });
    expect((await detail(bank)).linkedHoldings).toEqual([]);
    expect(await detail(wallet)).toMatchObject({ items: paid.items, linkedHoldings: [row] });
    expect(await list()).toMatchObject([
      { id: bank, linkedMarketCents: 0 }, { id: wallet, linkedMarketCents: 30000 },
    ]);
    expect((await wealth()).history).toEqual(history);
    expect((await admin.delete(path)).statusCode).toBe(200);
    expect((await detail(wallet)).linkedHoldings).toEqual([]);
    expect((await list()).every(account => account.linkedMarketCents === 0)).toBe(true);
    const restored = await admin.post(path + '/restore');
    expect(restored.json().holding.defaultAccountId).toBe(wallet);
    expect((await detail(wallet)).linkedHoldings).toEqual([row]);
    const cleared = await admin.patch(path, { version: restored.json().holding.version, defaultAccountId: null });
    expect(cleared.json().holding).toMatchObject({
      defaultAccountId: null, defaultAccountName: null, defaultAccountArchived: false,
    });
    expect(await detail(wallet)).toMatchObject({ items: paid.items, linkedHoldings: [] });
    expect((await list()).every(account => account.linkedMarketCents === 0)).toBe(true);
    expect((await wealth()).history).toEqual(history);
  });

  it('checks default account ownership, permissions and availability without preventing archival', async () => {
    const { admin, member, memberUser, adminUser, draft, bank, open, create } = await setup();
    const cash = await open('Cash', 'cash', '0', memberUser.id);
    const backfill = { ...draft, accountId: null, funding: 'historical' };
    expect((await member.post(holdings, {
      ...backfill, ownerUserId: adminUser.id, defaultAccountId: bank,
    })).statusCode).toBe(403);
    expect((await admin.post(holdings, { ...backfill, defaultAccountId: cash })).statusCode).toBe(400);
    const wallet = await open('Wallet', 'wallet', '0', memberUser.id);
    const { path } = await create({ ...backfill, ownerUserId: memberUser.id, defaultAccountId: wallet });
    const credit = await open('Card', 'credit', '0', memberUser.id);
    expect((await member.patch(path, { version: 1, defaultAccountId: credit })).statusCode).toBe(400);
    expect((await member.patch(path, { version: 1, defaultAccountId: cash })).statusCode).toBe(200);
    const url = accounts + '/' + cash;
    expect((await member.patch(url, { version: 1, archived: true })).statusCode).toBe(200);
    expect((await admin.get(path)).json().holding).toMatchObject({ defaultAccountId: cash, defaultAccountArchived: true });
    const edited = await member.patch(path, { version: 2, name: 'Renamed', defaultAccountId: cash });
    expect(edited.json().holding).toMatchObject({ name: 'Renamed', defaultAccountId: cash, defaultAccountArchived: true });
    expect((await member.patch(path, { version: 3, defaultAccountId: null })).statusCode).toBe(200);
    expect((await member.patch(path, { version: 4, defaultAccountId: cash })).statusCode).toBe(400);
  });

  it('reconciles net proceeds, fees, account ledgers and month-end wealth without recording daily spending', async () => {
    const { admin, adminUser, memberUser, today, bank, draft, open, create, list, detail, wealth } = await setup();
    const wallet = await open('Wallet', 'wallet', '0');
    const purchase = { ...draft, fee: '1.20', funding: 'account' };
    const { holding, events, changes, append, path } = await create(purchase);
    expect(holding.id).toBe(purchase.id);
    expect(holding).toMatchObject({ defaultAccountId: bank, defaultAccountName: 'Bank', defaultAccountArchived: false });
    expect(events).toMatchObject([{
      type: 'buy_initial', accountId: bank, accountName: 'Bank', amountCents: 30000, feeCents: 120, reinvest: false,
    }]);
    expect((await admin.post(holdings, purchase)).statusCode).toBe(200);
    expect((await detail(bank)).account).toMatchObject({ balanceCents: 69880, version: 2 });
    const extra = {
      id: randomUUID(), type: 'buy_more', accountId: bank, amount: '100', fee: '0.80', occurredOn: '2026-04-30',
    };
    await append(extra);
    expect((await admin.post(changes, extra)).statusCode).toBe(200);
    expect((await detail(bank)).account).toMatchObject({ balanceCents: 59800, version: 3 });
    await append({ type: 'dividend', amount: '10.25', fee: '0.25', accountId: bank, occurredOn: '2026-05-02' });
    await append({ type: 'redeem_part', amount: '160', fee: '1', accountId: wallet, occurredOn: '2026-05-03' });
    const beforeSale = (await wealth()).current;
    expect(beforeSale).toMatchObject({ liquidCents: 76700, holdingsCents: 24000, netWorthCents: 100700 });
    expect((await list()).map(a => a.linkedMarketCents)).toEqual([24000, 0]);
    const sale = await append({ type: 'redeem_all', amount: '246', fee: '1.50', accountId: wallet, occurredOn: today });
    expect((await detail(bank)).linkedHoldings).toEqual([]);
    expect(sale.summary).toMatchObject({
      status: 'settled', totalBoughtCents: 40200, totalRedeemedCents: 40350, totalDividendCents: 1025,
      totalFeeCents: 475, cumulativeGainCents: 1150, currentMarketCents: 0,
    });
    const history = (await wealth()).history;
    expect(history).toMatchObject([
      { date: '2026-04-30', liquidCents: 59800, holdingsCents: 40000, totalAssetsCents: 99800 },
      { date: today, liquidCents: 101150, holdingsCents: 0, totalAssetsCents: 101150, netWorthCents: 101150 },
    ]);
    expect((await wealth(adminUser.id)).history).toEqual(history);
    expect((await wealth(memberUser.id)).current.netWorthCents).toBe(0);
    expect((await list()).map(a => a.balanceCents)).toEqual([60800, 40350]);
    expect((await list()).map(a => a.linkedMarketCents)).toEqual([0, 0]);
    expect((await detail(bank)).items).toMatchObject([
      { type: 'dividend', amountCents: 1000, feeCents: 25, beforeCents: 59800, afterCents: 60800 },
      { type: 'buy_more', amountCents: -10080, feeCents: 80, beforeCents: 69880, afterCents: 59800 },
      { type: 'buy_initial', amountCents: -30120, feeCents: 120, beforeCents: 100000, afterCents: 69880 },
    ]);
    expect((await detail(wallet)).items).toMatchObject([
      { type: 'redeem_all', amountCents: 24450, beforeCents: 15900, afterCents: 40350, holdingId: holding.id },
      { type: 'redeem_part', amountCents: 15900, beforeCents: 0, afterCents: 15900, holdingName: draft.name },
    ]);
    for (const period of ['day', 'month?month=2026-04', 'month?month=2026-05']) {
      expect((await admin.get('/api/transactions/' + period)).json().totals)
        .toEqual({ income: 0, expense: 0, balance: 0 });
    }
    const redemption = changes + '/' + sale.event.id;
    expect((await admin.delete(redemption)).statusCode).toBe(200);
    expect((await detail(bank)).linkedHoldings).toMatchObject([{ id: holding.id, marketCents: 24000 }]);
    expect((await wealth()).current).toEqual(beforeSale);
    expect((await detail(wallet)).account.balanceCents).toBe(15900);
    expect((await admin.post(redemption + '/restore')).statusCode).toBe(200);
    const restoredWallet = await detail(wallet);
    expect((await admin.post(redemption + '/restore')).statusCode).toBe(200);
    expect(await detail(wallet)).toEqual(restoredWallet);
    expect((await wealth()).history).toEqual(history);

    expect((await admin.delete(path)).statusCode).toBe(200);
    expect((await wealth()).current).toMatchObject({ holdingsCents: 0, liquidCents: 100000 });
    expect(await detail(bank)).toMatchObject({ account: { balanceCents: 100000 }, items: [] });
    expect(await detail(wallet)).toMatchObject({ account: { balanceCents: 0 }, items: [] });
    expect((await admin.post(path + '/restore')).statusCode).toBe(200);
    expect((await wealth()).history).toEqual(history);
    expect((await detail(wallet)).items).toEqual(restoredWallet.items);
  });

  it('rejects a different purchase or cash movement under an existing UUID without touching either account', async () => {
    const { admin, bank, memberUser, draft, open, create, detail } = await setup();
    const cash = await open('Cash', 'cash', '500');
    const purchase = { ...draft, fee: '1.20', initialQuantity: '30', initialUnitPrice: '10' };
    const { path, changes, append } = await create(purchase);
    const extra = {
      id: randomUUID(), type: 'buy_more', amount: '50', fee: '0.50', accountId: bank,
      occurredOn: '2026-04-16', quantity: '5',
    };
    await append(extra);
    const before = (await admin.get(path)).json();
    const originalBank = await detail(bank);
    const originalCash = await detail(cash);
    // This backdated addition repriced the opening NAV without changing its input.
    expect(before.events[0].amountCents).toBe(35000);
    expect((await admin.post(holdings, {
      ...purchase, initialAmount: 300, fee: 1.2, initialQuantity: '30.00', initialUnitPrice: '10.000',
    })).statusCode).toBe(200);
    expect((await admin.post(changes, { ...extra, amount: '50.00', funding: 'account' })).statusCode).toBe(200);
    for (const patch of [
      { accountId: cash }, { accountId: null, funding: 'historical' }, { initialAmount: '310' },
      { fee: '1.21' }, { initialQuantity: '30.00000001' }, { firstBoughtOn: undefined },
      { type: 'stock' }, { symbol: 'ABC' }, { name: 'Other' }, { ownerUserId: memberUser.id },
      { initialUnitPrice: '10.00000001' }, { initialUnitPrice: null },
      { initialUnitPrice: null, initialValuation: '350' },
    ]) {
      const response = await admin.post(holdings, { ...purchase, ...patch });
      expect(response.statusCode, JSON.stringify(patch)).toBe(409);
    }
    for (const patch of [
      { accountId: cash }, { accountId: null, funding: 'historical' }, { amount: '51' },
      { fee: '0.51' }, { fee: '0.501' }, { type: 'redeem_part' }, { quantity: '5.00000001' },
      { occurredOn: '2026-04-18' }, { occurredOn: undefined },
    ]) {
      const response = await admin.post(changes, { ...extra, ...patch });
      expect(response.statusCode, JSON.stringify(patch)).toBe(409);
    }
    expect((await admin.get(path)).json()).toEqual(before);
    expect(await detail(bank)).toEqual(originalBank);
    expect(await detail(cash)).toEqual(originalCash);
  });

  it('retries implicit dates across midnight and distinguishes reinvestment, historical cash and NAV amounts', async () => {
    let now = '2026-05-10T15:59:00Z';
    const { admin, draft, create } = await setup(() => new Date(now));
    const purchase = { ...draft, firstBoughtOn: undefined, initialQuantity: '30', initialValuation: '310' };
    const { changes, append, path } = await create(purchase);
    const dividend = { id: randomUUID(), type: 'dividend', amount: '10', quantity: '1', reinvest: true };
    const nav = { id: randomUUID(), type: 'valuation', unitPrice: '10' };
    await append(dividend);
    await append(nav);
    now = '2026-05-10T16:01:00Z';
    expect((await admin.post(holdings, purchase)).statusCode).toBe(200);
    expect((await admin.post(holdings, { ...purchase, initialValuation: '311' })).statusCode).toBe(409);
    expect((await admin.post(changes, dividend)).statusCode).toBe(200);
    expect((await admin.post(changes, {
      ...dividend, reinvest: false, funding: 'historical', quantity: null,
    })).statusCode).toBe(409);
    expect((await admin.post(changes, nav)).statusCode).toBe(200);
    expect((await admin.post(changes, { ...nav, unitPrice: '10.00000001' })).statusCode).toBe(409);
    expect((await admin.post(changes, { ...nav, unitPrice: null, amount: '310' })).statusCode).toBe(409);
    expect((await admin.get(path)).json().events).toHaveLength(4);
  });

  it('replays reinvested units through later NAVs and moves cash only when a payout is selected', async () => {
    const { admin, bank, draft, create, detail, wealth } = await setup();
    const { append, changes, path } = await create({ ...draft, initialAmount: '100', initialQuantity: '10' });
    const initialBank = await detail(bank);
    const quote = await append({ type: 'valuation', unitPrice: '10.50', occurredOn: '2026-05-03' });
    expect(quote.event.amountCents).toBe(10500);
    const dividend = { type: 'dividend', amount: '21', fee: '1', reinvest: true, occurredOn: '2026-05-02' };
    expect((await admin.post(changes, dividend)).statusCode).toBe(400);
    const added = await append({ ...dividend, quantity: '2' });
    expect(added.event).toMatchObject({ accountId: null, reinvest: true, feeCents: 100 });
    expect(added.summary).toMatchObject({
      currentMarketCents: 12600, totalBoughtCents: 10000, cumulativeGainCents: 2600, quantity: '12',
    });
    const latestPrice = async () => (await admin.get(path)).json().events[0].amountCents;
    expect(await latestPrice()).toBe(12600);
    expect(await detail(bank)).toMatchObject({
      account: initialBank.account, items: initialBank.items,
      linkedHoldings: [{ id: draft.id, marketCents: 12600, cumulativeGainCents: 2600 }],
    });
    expect((await wealth()).current.totalAssetsCents).toBe(102600);
    const payout = changes + '/' + added.event.id;
    const asCash = await admin.patch(payout, {
      version: added.event.version, reinvest: false, quantity: null, funding: 'account', accountId: bank,
    });
    expect(asCash.statusCode, asCash.body).toBe(200);
    expect(asCash.json().summary).toMatchObject({ quantity: '10', cumulativeGainCents: 2500 });
    expect(await latestPrice()).toBe(10500);
    expect((await detail(bank)).account.balanceCents).toBe(92000);
    const back = await admin.patch(payout, {
      version: asCash.json().event.version, reinvest: true, quantity: '2', accountId: null,
    });
    expect(back.statusCode, back.body).toBe(200);
    expect((await detail(bank)).items).toEqual(initialBank.items);
    expect((await admin.delete(payout)).statusCode).toBe(200);
    expect(await latestPrice()).toBe(10500);
    expect((await admin.post(payout + '/restore')).statusCode).toBe(200);
    expect(await latestPrice()).toBe(12600);
    expect((await wealth()).current.totalAssetsCents).toBe(102600);
  });

  it('preserves historical entries until explicitly linked and recalculates old and new accounts across months', async () => {
    const { admin, bank, draft, create, detail, open, wealth } = await setup();
    const cash = await open('Cash', 'cash', '500');
    const { events, changes } = await create({ ...draft, funding: 'historical', accountId: null, defaultAccountId: bank });
    const initial = changes + '/' + events[0].id;
    expect((await admin.patch(initial, { version: 1, amount: '250' })).statusCode).toBe(200);
    expect((await detail(bank)).items).toEqual([]);
    expect((await wealth()).current.totalAssetsCents).toBe(175000);
    const linked = await admin.patch(initial, { version: 2, funding: 'account', accountId: bank, fee: '0.50' });
    expect(linked.statusCode, linked.body).toBe(200);
    expect((await detail(bank)).account).toMatchObject({ balanceCents: 74950, version: 2 });
    expect((await wealth()).history[0]).toMatchObject({ liquidCents: 124950, holdingsCents: 25000 });
    const correction = { version: 3, accountId: cash, amount: '200', fee: '0.75', occurredOn: '2026-05-02' };
    expect((await admin.patch(initial, correction)).statusCode).toBe(200);
    expect((await admin.patch(initial, correction)).statusCode).toBe(409);
    expect(await detail(bank)).toMatchObject({ account: { balanceCents: 100000, version: 3 }, items: [] });
    expect(await detail(cash)).toMatchObject({
      account: { balanceCents: 29925, version: 2 },
      items: [{ type: 'buy_initial', amountCents: -20075, feeCents: 75, occurredOn: correction.occurredOn }],
    });
    expect((await wealth()).history).toMatchObject([
      { liquidCents: 150000, holdingsCents: 0, netWorthCents: 150000 },
      { liquidCents: 129925, holdingsCents: 20000, netWorthCents: 149925 },
    ]);
  });

  it('rejects unsupported accounts, dates, fees and conflicting modes without changing balances or versions', async () => {
    const { admin, bank, member, memberUser, draft, create, detail, list, open } = await setup();
    const other = await open('Other', 'wallet', '100', memberUser.id);
    for (const type of ['credit', 'loan', 'asset'] as const) {
      const accountId = await open(type, type, '0');
      expect((await admin.post(holdings, { ...draft, accountId })).statusCode).toBe(400);
    }
    expect((await member.post(holdings, draft)).statusCode).toBe(403);
    for (const patch of [
      { accountId: other }, { accountId: undefined }, { accountId: null, funding: 'account' },
      { firstBoughtOn: '2026-03-31' },
      { funding: 'historical' }, { fee: '-1' }, { fee: '0.001' }, { reinvest: true },
    ]) {
      expect((await admin.post(holdings, { ...draft, ...patch })).statusCode, JSON.stringify(patch)).toBe(400);
    }
    expect((await list()).every(a => a.version === 1)).toBe(true);
    const { changes, path, events, holding } = await create({ ...draft, defaultAccountId: null });
    const before = await detail(bank);
    expect(holding.defaultAccountId).toBeNull();
    expect(before).toMatchObject({ linkedHoldings: [], items: [{ type: 'buy_initial', amountCents: -30000 }] });
    for (const invalid of [
      { type: 'buy_more', funding: 'account' }, { type: 'redeem_part' }, { type: 'dividend' },
      { type: 'valuation', accountId: bank },
      { type: 'valuation', fee: '0.10' }, { type: 'dividend', reinvest: true, accountId: bank },
      { type: 'redeem_part', accountId: bank, fee: '3' }, { type: 'dividend', accountId: bank, fee: '4' },
      { type: 'redeem_all', accountId: other }, { type: 'buy_more', accountId: bank, reinvest: true },
    ]) {
      const response = await admin.post(changes, { ...invalid, amount: '3' });
      expect(response.statusCode, response.body).toBe(400);
    }
    const initial = changes + '/' + events[0].id;
    expect((await admin.patch(path, { version: 1, ownerUserId: memberUser.id })).statusCode).toBe(400);
    expect((await admin.patch(initial, { version: 1, accountId: other })).statusCode).toBe(400);
    expect((await admin.patch(initial, { version: 1, accountId: null })).statusCode).toBe(400);
    expect((await member.delete(path)).statusCode).toBe(403);
    expect((await admin.get(path)).json().events).toHaveLength(1);
    expect(await detail(bank)).toEqual(before);
    expect((await detail(other)).account.version).toBe(1);
  });

  it('lets a recorder maintain another member’s historical holding without control over their cash', async () => {
    const { admin, adminUser, member, memberUser, draft, bank, detail, open } = await setup();
    const cash = await open('Cash', 'cash', '0', memberUser.id);
    const response = await member.post(holdings, {
      ...draft, ownerUserId: memberUser.id, accountId: null, funding: 'historical', defaultAccountId: cash,
    });
    expect(response.statusCode).toBe(201);
    const path = holdings + '/' + draft.id;
    expect((await admin.patch(path, { version: 1, ownerUserId: adminUser.id, defaultAccountId: bank })).statusCode).toBe(200);
    expect((await member.patch(path, { version: 2, defaultAccountId: null })).statusCode).toBe(403);
    expect((await member.patch(path, { version: 2, ownerUserId: memberUser.id })).statusCode).toBe(403);
    const edit = await member.patch(path, { version: 2, note: 'Reviewed' });
    expect(edit.json().holding).toMatchObject({ note: 'Reviewed', defaultAccountId: bank });
    const linked = await admin.post(path + '/events', { type: 'buy_more', amount: '20', accountId: bank });
    expect(linked.statusCode).toBe(201);
    const history = (await member.get(path)).json();
    expect(history.holding.canEdit).toBe(true);
    expect(history.events).toMatchObject([
      { accountId: bank, accountArchived: false, canEdit: false },
      { type: 'buy_initial', canEdit: true },
    ]);
    expect((await member.delete(path + '/events/' + linked.json().event.id)).statusCode).toBe(403);
    expect((await member.delete(path)).statusCode).toBe(403);
    expect((await detail(bank)).account.balanceCents).toBe(98000);
  });

  it('keeps historical additions off the account and rechecks the owner when restoring a linked trade', async () => {
    const { admin, memberUser, draft, create, detail, bank, wealth } = await setup();
    const { append, path, changes } = await create({
      ...draft, funding: 'historical', accountId: null, defaultAccountId: bank,
    });
    await append({ type: 'buy_more', funding: 'historical', amount: '50', occurredOn: '2026-04-16' });
    expect((await detail(bank)).items).toEqual([]);
    const { event } = await append({ type: 'dividend', accountId: bank, amount: '10' });
    const payout = changes + '/' + event.id;
    expect((await admin.delete(payout)).statusCode).toBe(200);
    const version = (await admin.get(path)).json().holding.version;
    const moved = await admin.patch(path, { version, ownerUserId: memberUser.id });
    expect(moved.json().holding).toMatchObject({ ownerUserId: memberUser.id, defaultAccountId: null, defaultAccountName: null });
    const before = await detail(bank);
    expect(before.linkedHoldings).toEqual([]);
    expect((await admin.post(payout + '/restore')).statusCode).toBe(400);
    expect(await detail(bank)).toEqual(before);
    expect((await wealth(memberUser.id)).current).toMatchObject({ holdingsCents: 35000, liquidCents: 0 });
  });

  it('checks archived accounts on edits, deletion and undo, including multi-account holding deletion', async () => {
    const { admin, bank, draft, open, create, detail } = await setup();
    const cash = await open('Cash', 'cash', '10');
    const { append, path, changes } = await create(draft);
    const { event } = await append({ type: 'buy_more', accountId: cash, amount: '10' });
    const purchase = changes + '/' + event.id;
    const setArchived = async (archived: boolean) => {
      const { account } = await detail(cash);
      const response = await admin.patch(accounts + '/' + cash, { version: account.version, archived });
      expect(response.statusCode, response.body).toBe(200);
    };
    await setArchived(true);
    expect((await admin.get(path)).json().events).toMatchObject([
      { id: event.id, accountArchived: true, canEdit: false },
      { accountId: bank, accountArchived: false, canEdit: true },
    ]);
    const before = await detail(bank);
    expect((await admin.patch(purchase, { version: 1, accountId: bank })).statusCode).toBe(400);
    expect((await admin.delete(purchase)).statusCode).toBe(400);
    expect((await admin.delete(path)).statusCode).toBe(400);
    expect(await detail(bank)).toEqual(before);
    expect((await detail(cash)).account.balanceCents).toBe(0);
    await setArchived(false);
    expect((await admin.delete(purchase)).statusCode).toBe(200);
    const { account } = await detail(cash);
    const adjustment = await admin.post(accounts + '/' + cash + '/adjustments', {
      version: account.version, occurredOn: '2026-05-10', amount: '-10',
    });
    expect(adjustment.statusCode).toBe(201);
    await setArchived(true);
    expect((await admin.post(purchase + '/restore')).statusCode).toBe(400);
    expect((await detail(cash)).account.balanceCents).toBe(0);
    expect((await admin.get(path)).json().events).toHaveLength(1);
  });
});
