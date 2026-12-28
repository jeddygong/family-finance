import { afterEach, expect, it } from 'vitest';
import type { HoldingMarketStatus } from '@family-finance/shared';
import { setLocale } from '../src/i18n';
import { marketLabel, syncFeedback } from '../src/views/holdings/marketDisplay';

afterEach(() => setLocale('en'));

it('shows a source only for linked holdings and localizes missing setup steps', () => {
  const status: HoldingMarketStatus = {
    mode: 'ready', provider: 'eastmoney', autoSync: true,
    quoteDate: null, lastAttemptAt: null, lastSuccessAt: null, error: null,
  };
  setLocale('en');
  expect(marketLabel(status)).toContain('Eastmoney');
  expect(marketLabel({ ...status, mode: 'manual' })).toBe('Manual valuation');
  expect(marketLabel({ ...status, mode: 'off' })).toBe('Price source off');
  setLocale('zh-CN');
  expect(marketLabel(status)).toContain('天天基金');
  expect(marketLabel({ ...status, mode: 'missing_units' })).toBe('待补充份额');
});

it('reports partial failures, cached prices and protected manual entries separately', () => {
  setLocale('zh-CN');
  const result = syncFeedback([
    { holdingId: 'a', status: 'updated' },
    { holdingId: 'b', status: 'manual' },
    { holdingId: 'c', status: 'failed', error: 'quota' },
    { holdingId: 'd', status: 'unchanged', cached: true },
  ]);
  expect(result.variant).toBe('error');
  expect(result.message).toBe('已更新 1 只 · 无变化 1 只 · 保留手动估值 1 只 · 失败 1 只 · 使用缓存 1 只');
  expect(syncFeedback([]).variant).toBe('info');
  expect(syncFeedback([{ holdingId: 'a', status: 'unchanged' }]).variant).toBe('info');
  expect(syncFeedback([{ holdingId: 'a', status: 'updated' }]).variant).toBe('success');
});
