import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('uses the household calculation for the demo, including member filters and chart details', async () => {
  vi.stubEnv('MODE', 'demo');
  const { fetchAccount, fetchAccounts, fetchWealth } = await import('../src/api/accounts');
  const { fetchMonthTransactions } = await import('../src/api/transactions');
  const { fetchHoldingsOverview } = await import('../src/api/holdings');
  const { current, history } = await fetchWealth();
  expect(current).toMatchObject({
    holdingsCents: 31200000, liquidCents: 15600000, otherAssetsCents: 5200000,
    totalAssetsCents: 52000000, liabilitiesCents: 3200000, netWorthCents: 48800000,
  });
  expect(history.length).toBeGreaterThan(12);
  const first = await fetchWealth('demo-editor');
  const second = await fetchWealth('demo-partner');
  expect(first.current.netWorthCents + second.current.netWorthCents).toBe(current.netWorthCents);
  expect(first.accounts.every(account => account.ownerUserId === 'demo-editor')).toBe(true);
  expect((await fetchAccounts()).items.every(account => !account.canEdit)).toBe(true);
  expect((await fetchAccount('demo-main')).items).toHaveLength(12);
  expect((await fetchHoldingsOverview()).totals.totalMarketCents).toBe(current.holdingsCents);
  const month = await fetchMonthTransactions({ includeItems: true });
  expect(month.totals).toEqual({ income: 2680000, expense: 860000, balance: 1820000 });
  expect(month.items?.filter(item => item.type === 'expense')).toHaveLength(6);
  expect((await fetchMonthTransactions()).items).toBeUndefined();
});

it('shows a funded purchase and cash dividend without allowing demo holding changes', async () => {
  vi.stubEnv('MODE', 'demo');
  const { fetchAccount, fetchWealth } = await import('../src/api/accounts');
  const { fetchHoldingDetail, createHoldingEvent } = await import('../src/api/holdings');
  const { holding, events } = await fetchHoldingDetail('demo-index');
  const { account, items } = await fetchAccount('demo-wallet');
  expect(account.canEdit).toBe(false);
  expect(account.balanceCents).toBe(1000000);
  expect((await fetchWealth()).accounts.find(item => item.id === account.id)?.balanceCents).toBe(account.balanceCents);
  expect(holding.summary).toMatchObject({ totalBoughtCents: 900000, totalFeeCents: 200, totalDividendCents: 1200 });
  expect(events.filter(event => event.accountId)).toMatchObject([
    { type: 'dividend', accountId: account.id, accountName: account.name, canEdit: false },
    { type: 'buy_more', accountId: account.id, feeCents: 200, amountCents: 149800, canEdit: false },
  ]);
  expect(items).toMatchObject([
    { type: 'dividend', amountCents: 1200, beforeCents: 998800, afterCents: account.balanceCents },
    { type: 'buy_more', amountCents: -150000, feeCents: 200, beforeCents: account.openingCents, afterCents: 998800 },
  ]);
  expect(items.every(item => item.holdingId === holding.id && item.holdingName === holding.name)).toBe(true);
  await expect(createHoldingEvent(holding.id, {
    type: 'dividend', occurredOn: account.openedOn, amount: '100', accountId: account.id,
  })).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('shows a linked fund without adding its value to cash or counting it twice', async () => {
  vi.stubEnv('MODE', 'demo');
  const { fetchAccount, fetchWealth } = await import('../src/api/accounts');
  const { fetchHoldingDetail } = await import('../src/api/holdings');
  const { account, linkedHoldings } = await fetchAccount('demo-wallet');
  const { holding } = await fetchHoldingDetail('demo-index');
  expect(holding).toMatchObject({
    defaultAccountId: account.id, defaultAccountName: account.name, defaultAccountArchived: false, canEdit: false,
  });
  expect(linkedHoldings).toEqual([{
    id: holding.id, name: holding.name, institutionName: holding.institutionName,
    marketCents: 932600, cumulativeGainCents: 33800,
  }]);
  expect((await fetchAccount('demo-main')).linkedHoldings).toEqual([]);
  expect(account.balanceCents).toBe(1000000);
  expect((await fetchWealth()).current.totalAssetsCents).toBe(52000000);
});

it('shows the balance, open holdings value and total on each eligible account card in both languages', async () => {
  vi.stubEnv('MODE', 'demo');
  const { createSSRApp } = await import('vue');
  const { renderToString } = await import('vue/server-renderer');
  const { createPinia } = await import('pinia');
  const { setLocale } = await import('../src/i18n');
  const { default: AccountAmounts } = await import('../src/views/accounts/AccountAmounts.vue');
  const { fetchAccounts } = await import('../src/api/accounts');
  const { items } = await fetchAccounts();
  const render = (id: string) => renderToString(createSSRApp(AccountAmounts, {
    account: items.find(row => row.id === id)!,
  }).use(createPinia()));
  for (const locale of ['en', 'zh-CN'] as const) {
    setLocale(locale);
    const html = await render('demo-wallet');
    expect(html).toContain(locale === 'en' ? 'Current balance' : '当前余额');
    expect(html).toContain(locale === 'en' ? 'Holdings value' : '关联理财市值');
    expect(html).toContain(locale === 'en' ? 'Account total' : '账户合计');
    expect(html).toContain('10,000.00');
    expect(html).toContain('9,326.00');
    expect(html).toContain('19,326.00');
    const bank = await render('demo-main');
    expect(bank).toContain('0.00');
    expect(bank.match(/<dd /g)).toHaveLength(3);
    expect((await render('demo-loan')).match(/<dd /g)).toHaveLength(1);
  }
});

it('renders the combined total and a localized link to the fund in both languages', async () => {
  vi.stubEnv('MODE', 'demo');
  const { createSSRApp } = await import('vue');
  const { renderToString } = await import('vue/server-renderer');
  const { createMemoryHistory, createRouter } = await import('vue-router');
  const { createPinia } = await import('pinia');
  const { setLocale } = await import('../src/i18n');
  const { default: AccountHoldings } = await import('../src/views/accounts/AccountHoldings.vue');
  const { fetchAccount } = await import('../src/api/accounts');
  const { account, linkedHoldings } = await fetchAccount('demo-wallet');
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/holdings/:id', name: 'holding-detail', component: {} }],
  });
  for (const locale of ['en', 'zh-CN'] as const) {
    setLocale(locale);
    const app = createSSRApp(AccountHoldings, { items: linkedHoldings, balanceCents: account.balanceCents });
    const html = await renderToString(app.use(createPinia()).use(router));
    expect(html).toContain('19,326.00');
    expect(html).toContain('href="/holdings/demo-index"');
    expect(html).toContain(locale === 'en' ? 'Horizon Index Fund' : '远山指数基金');
  }
});

it('keeps gain colors when remembering categories and institutions in the demo session', async () => {
  vi.stubEnv('MODE', 'demo');
  const { createPinia } = await import('pinia');
  const { useAuthStore } = await import('../src/stores/auth');
  const auth = useAuthStore(createPinia());
  await auth.bootstrap();
  auth.setPreferences({ ...auth.preferences!, gainColor: 'green-up' });
  auth.patchLastInstitution('demo-bank');
  auth.patchLastCategory('income', 'income-salary');
  expect(auth.preferences).toMatchObject({
    gainColor: 'green-up', lastInstitutionId: 'demo-bank', lastIncomeCategoryId: 'income-salary',
  });
});

it('requires a selectable account for new demo entries and keeps legacy entries editable', async () => {
  vi.stubEnv('MODE', 'demo');
  const { apiRequest } = await import('../src/api/client');
  const { fetchAccountOptions, fetchWealth } = await import('../src/api/accounts');
  const { createTransaction, fetchDayTransactions, updateTransaction } = await import('../src/api/transactions');
  const { items } = await fetchAccountOptions();
  expect(items.map(item => item.id)).toEqual(['demo-main', 'demo-wallet', 'demo-credit']);
  const { today, current } = await fetchWealth();
  const income = { type: 'income', amount: '100', categoryId: 'income-salary', date: today, note: '' } as const;
  for (const accountId of [undefined, null, '', '   ', 'demo-saving', 'missing']) {
    await expect(apiRequest('/api/transactions', {
      method: 'POST', body: { ...income, accountId },
    })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR', fieldErrors: [{ field: 'accountId', message: '请选择关联账户' }],
    });
  }
  const legacy = (await fetchDayTransactions()).items.find(item => item.canEdit && !item.accountId)!;
  await updateTransaction(legacy.id, { version: legacy.version, note: 'Updated' });
  expect((await fetchWealth()).current).toEqual(current);
  const { transaction } = await createTransaction({ ...income, accountId: 'demo-main' });
  expect(transaction).toMatchObject({ accountId: 'demo-main', accountName: '工资卡' });
  expect((await fetchWealth()).current.totalAssetsCents).toBe(current.totalAssetsCents + 10000);
});

it('uses a synthetic in-memory ledger and keeps demo requests off the network', async () => {
  vi.stubEnv('MODE', 'demo');
  const network = vi.fn(() => { throw new Error('Unexpected network request'); });
  vi.stubGlobal('fetch', network);
  const { fetchBootstrap } = await import('../src/api/auth');
  const { fetchAccount } = await import('../src/api/accounts');
  const { apiRequest } = await import('../src/api/client');
  const { fetchHoldingsOverview, fetchHoldingDetail, fetchHoldingPerformance } = await import('../src/api/holdings');
  const {
    createTransaction, deleteTransaction, fetchDayTransactions, fetchMonthTransactions,
    restoreTransaction, updateTransaction,
  } = await import('../src/api/transactions');

  const session = await fetchBootstrap();
  expect(session.user?.email).toBe('he@example.test');
  expect(session.family?.currency).toBe('CNY');
  expect(session.preferences?.gainColor).toBe('red-up');
  const original = await fetchDayTransactions();
  const walletBalance = async () => (await fetchAccount('demo-wallet')).account.balanceCents;
  const startingBalance = await walletBalance();
  const { transaction } = await createTransaction({
    accountId: 'demo-wallet',
    type: 'expense', amount: '12.34', categoryId: 'expense-food', date: original.today, note: '测试样例',
  });
  expect(await walletBalance()).toBe(startingBalance - 1234);
  const { transaction: edited } = await updateTransaction(transaction.id, {
    version: transaction.version, amount: '15',
  });
  expect(edited.amountCents).toBe(1500);
  expect(await walletBalance()).toBe(startingBalance - 1500);
  expect((await fetchDayTransactions()).totals.expense).toBe(original.totals.expense + 1500);
  expect((await fetchMonthTransactions()).activeDates).toContain(original.today);
  await deleteTransaction(transaction.id);
  expect(await walletBalance()).toBe(startingBalance);
  expect((await fetchDayTransactions()).totals.expense).toBe(original.totals.expense);
  await restoreTransaction(transaction.id);
  expect(await walletBalance()).toBe(startingBalance - 1500);
  expect((await fetchDayTransactions()).items.find(({ id }) => id === transaction.id)?.note).toBe('测试样例');

  const holdings = await fetchHoldingsOverview();
  expect(holdings.groups).toHaveLength(2);
  expect(holdings.settled).toHaveLength(1);
  const deposit = (await fetchHoldingDetail('demo-deposit')).holding;
  const selected = await fetchHoldingsOverview(deposit.ownerUserId);
  expect(selected.groups.flatMap(group => group.items.map(item => item.id)).sort()).toEqual(['demo-deposit', 'demo-growth']);
  expect(selected.settled).toEqual([]);
  expect((await fetchHoldingPerformance(deposit.ownerUserId)).items.map(item => item.holdingId).sort())
    .toEqual(['demo-deposit', 'demo-growth']);
  expect(holdings.groups.flatMap(group => group.items).find(item => item.id === 'demo-index')?.summary.hasBuyMore).toBe(true);
  expect((await fetchHoldingDetail('demo-index')).holding.canEdit).toBe(false);
  const history = await fetchHoldingPerformance();
  const latest = history.items.find((item) => item.holdingId === 'demo-index')?.points.at(-1);
  expect(latest).toMatchObject({ date: history.today, kind: 'daily', quantity: '1000', gainCents: 1200 });
  await expect(apiRequest('/api/auth/login', { method: 'POST' })).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  expect(network).not.toHaveBeenCalled();
});
