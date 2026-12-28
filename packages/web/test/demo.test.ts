import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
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

it('uses a synthetic in-memory ledger and keeps demo requests off the network', async () => {
  vi.stubEnv('MODE', 'demo');
  const network = vi.fn(() => { throw new Error('Unexpected network request'); });
  vi.stubGlobal('fetch', network);
  const { fetchBootstrap } = await import('../src/api/auth');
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
  const { transaction } = await createTransaction({
    type: 'expense', amount: '12.34', categoryId: 'expense-food', date: original.today, note: '测试样例',
  });
  const { transaction: edited } = await updateTransaction(transaction.id, {
    version: transaction.version, amount: '15',
  });
  expect(edited.amountCents).toBe(1500);
  expect((await fetchDayTransactions()).totals.expense).toBe(original.totals.expense + 1500);
  expect((await fetchMonthTransactions()).activeDates).toContain(original.today);
  await deleteTransaction(transaction.id);
  expect((await fetchDayTransactions()).totals.expense).toBe(original.totals.expense);
  await restoreTransaction(transaction.id);
  expect((await fetchDayTransactions()).items.find(({ id }) => id === transaction.id)?.note).toBe('测试样例');

  const holdings = await fetchHoldingsOverview();
  expect(holdings.groups).toHaveLength(2);
  expect(holdings.settled).toHaveLength(1);
  expect((await fetchHoldingDetail('demo-index')).holding.canEdit).toBe(false);
  const history = await fetchHoldingPerformance();
  const latest = history.items.find((item) => item.holdingId === 'demo-index')?.points.at(-1);
  expect(latest).toMatchObject({ date: history.today, kind: 'daily', quantity: '1000', gainCents: 1200 });
  await expect(apiRequest('/api/auth/login', { method: 'POST' })).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  expect(network).not.toHaveBeenCalled();
});
