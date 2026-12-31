import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { HoldingMarketStatus } from '@family-finance/shared';
import * as marketApi from '../src/api/market';
import { useUiStore } from '../src/stores/ui';
import { useMarketSync } from '../src/views/holdings/useMarketSync';
import { setLocale, t } from '../src/i18n';
import { marketLabel, marketPresentation, syncFeedback, updateStatus } from '../src/views/holdings/marketDisplay';
import { instrumentHint } from '../src/views/holdings/instrumentForm';

afterEach(() => {
  setLocale('en');
  vi.restoreAllMocks();
});

it('refreshes only the selected owner or all members, locking until the overview reloads', async () => {
  setActivePinia(createPinia());
  vi.spyOn(useUiStore(), 'showToast').mockImplementation(() => {});
  const sync = vi.spyOn(marketApi, 'syncMarket').mockResolvedValue({ items: [] });
  const reload = vi.fn(async () => {});
  const { syncing, refreshPortfolio } = useMarketSync(reload);
  const pending = refreshPortfolio('owner-1');
  expect(syncing.value).toBeTruthy();
  await refreshPortfolio('');
  await pending;
  expect(sync.mock.calls).toEqual([[{ memberId: 'owner-1' }]]);
  expect(syncing.value).toBeFalsy();
  await refreshPortfolio('');
  expect(sync).toHaveBeenLastCalledWith({});
  expect(reload).toHaveBeenCalledTimes(2);
});

it('allows another portfolio refresh after a network failure', async () => {
  setActivePinia(createPinia());
  const toast = vi.spyOn(useUiStore(), 'showToast').mockImplementation(() => {});
  vi.spyOn(marketApi, 'syncMarket').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [] });
  const reload = vi.fn(async () => {});
  const { syncing, refreshPortfolio } = useMarketSync(reload);
  await refreshPortfolio('');
  expect(toast).toHaveBeenCalledWith(t('quotes.unconfirmed'), 'error', 5000);
  expect(syncing.value).toBeFalsy();
  expect(reload).not.toHaveBeenCalled();
  await refreshPortfolio('');
  expect(reload).toHaveBeenCalledOnce();
});

it('sends failed-only updates as a single member-scoped request', async () => {
  setActivePinia(createPinia());
  vi.spyOn(useUiStore(), 'showToast').mockImplementation(() => {});
  const sync = vi.spyOn(marketApi, 'syncMarket').mockResolvedValue({ items: [] });
  const reload = vi.fn(async () => {});
  const { retryFailed } = useMarketSync(reload);
  await retryFailed('alice');
  await retryFailed();
  expect(sync.mock.calls).toEqual([[{ memberId: 'alice', failedOnly: true }], [{ failedOnly: true }]]);
  expect(reload).toHaveBeenCalledTimes(2);
});

it('distinguishes the price date from the successful check and protects manual marks', () => {
  const today = '2026-05-08';
  const market: HoldingMarketStatus = {
    mode: 'ready', provider: 'chinawealth', autoSync: true, error: null,
    quoteDate: today, quoteApplied: true, lastAttemptAt: '2026-05-08T00:00:00Z', lastSuccessAt: '2026-05-08T00:00:00Z',
  };
  const show = (patch: Partial<HoldingMarketStatus>) => updateStatus({ ...market, ...patch }, 'bank_wealth', today);
  for (const language of ['en', 'zh-CN'] as const) {
    setLocale(language);
    expect(show({})).toMatchObject({ kind: 'current', label: language === 'en' ? 'Up to date' : '已更新' });
    expect(show({ quoteDate: '2026-05-07' })).toMatchObject({ kind: 'waiting', retry: false });
    expect(show({ quoteApplied: false })).toMatchObject({ kind: 'protected', retry: false });
    expect(show({ quoteDate: null, lastSuccessAt: null })).toMatchObject({ kind: 'pending', retry: false });
    expect(show({ error: 'no_data' })).toMatchObject({ kind: 'waiting', retry: false });
    expect(show({ error: 'unavailable' })).toMatchObject({ kind: 'failed', retry: true });
    expect(show({ error: 'invalid_key' })).toMatchObject({ kind: 'failed', retry: false });
    expect(show({ error: 'quota' })).toMatchObject({ kind: 'failed', retry: false });
    expect(show({ error: 'restricted', pausedUntil: '2026-05-08T01:00:00Z' })).toMatchObject({ kind: 'paused', retry: false });
    expect(updateStatus(undefined, 'gold', today)).toMatchObject({ kind: 'manual', retry: false });
  }
});

it('keeps offline demo price dates aligned with the valuation and leaves manual holdings alone', async () => {
  const { sampleHoldings } = await import('../src/demo/fixtures');
  const { sampleMarketUpdate } = await import('../src/demo/market');
  const today = '2026-05-08';
  const holdings = sampleHoldings(today).map(row => row.holding);
  const ready = holdings.filter(item => sampleMarketUpdate(item).market);
  expect(ready.map(item => item.id)).toEqual(['demo-index']);
  const sample = sampleMarketUpdate(ready[0]!);
  expect(sample.market).toMatchObject({ quoteDate: today, quoteApplied: true, autoSync: false });
  expect(sample.canEdit).toBe(false);
  expect(ready[0]?.market).toBeUndefined();
});

it('pairs each price status with the permitted action and distinguishes pending NAVs from failures', () => {
  setLocale('zh-CN');
  const status: HoldingMarketStatus = {
    mode: 'ready', provider: 'eastmoney', autoSync: false, error: null,
    quoteDate: null, lastAttemptAt: null, lastSuccessAt: null,
  };
  const show = (patch: Partial<HoldingMarketStatus>, admin = true) =>
    marketPresentation({ ...status, ...patch }, 'fund', '2026-05-08', admin);
  expect(show({})).toMatchObject({ label: '已关联行情', button: '更新收益', action: 'sync' });
  expect(show({ mode: 'missing_units' })).toMatchObject({ button: '补充份额', action: 'units' });
  expect(show({ mode: 'off' })).toMatchObject({ button: '行情设置', action: 'settings' });
  expect(show({ mode: 'off' }, false)).toMatchObject({ action: 'manual' });
  expect(show({ mode: 'unsupported' })).toMatchObject({ action: 'manual' });
  expect(show({ mode: 'settled' })).toMatchObject({ action: 'none' });
  expect(show({ quoteDate: '2026-05-07' })).toMatchObject({ label: '等待净值公布', button: '重新获取' });
  expect(show({ error: 'no_data' })).toMatchObject({ tone: 'pending', action: 'sync' });
  expect(show({ quoteDate: '2026-05-07', error: 'unavailable' })).toMatchObject({ tone: 'failed', button: '重新获取' });
  expect(show({ quoteDate: '2026-05-08' })).toMatchObject({ tone: 'ready', button: '更新收益' });
  expect(marketPresentation({ ...status, mode: 'manual' }, 'bank_wealth', '2026-05-08', true))
    .toMatchObject({ label: '手动估值', button: '手动录入收益' });
  expect(syncFeedback([{ holdingId: 'abc', status: 'failed', error: 'no_data' }]).variant).toBe('info');
});

it('shows a source only for linked holdings and localizes missing setup steps', () => {
  const status: HoldingMarketStatus = {
    mode: 'ready', provider: 'eastmoney', autoSync: true,
    quoteDate: null, lastAttemptAt: null, lastSuccessAt: null, error: null,
  };
  setLocale('en');
  expect(marketLabel(status)).toContain('Eastmoney');
  expect(marketLabel({ ...status, mode: 'manual' })).toBe('Manual valuation');
  expect(marketLabel({ ...status, mode: 'off' })).toBe('Price source off');
  const unsupported = { ...status, mode: 'unsupported', provider: null } as const;
  expect(marketLabel(unsupported, 'bank_wealth')).toBe('Manual valuation');
  expect(marketLabel(unsupported, 'stock')).toBe('No matching source');
  setLocale('zh-CN');
  expect(marketLabel(status)).toContain('天天基金');
  expect(marketLabel(unsupported, 'bank_wealth')).toBe('手动估值');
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

const east = { chinaEnabled: true, globalProvider: 'off', autoSync: false } as const;
const bank = { type: 'bank_wealth', symbol: '133064A', exchange: '' } as const;
const etf = { type: 'etf', symbol: '510300', exchange: 'SH' } as const;

it.each(['en', 'zh-CN'] as const)('explains gold quotes and missing weight without requiring a product code in %s', locale => {
  setLocale(locale);
  const gold = { type: 'gold', symbol: '', exchange: '' } as const;
  const enabled = { ...east, chinaEnabled: false, goldEnabled: true };
  expect(instrumentHint(gold, 'CNY', enabled, false))
    .toEqual({ text: t('gold.spotWeight', { currency: 'CNY' }), suggestUnits: true });
  expect(instrumentHint(gold, 'USD', enabled, true).text).toBe(t('gold.spotManual', { currency: 'USD' }));
  expect(instrumentHint(gold, 'USD', { ...enabled, autoSync: true }, true).text)
    .toBe(t('gold.spotAuto', { currency: 'USD' }));
  const custom = { ...enabled, globalProvider: 'custom' } as const;
  expect(instrumentHint({ ...gold, symbol: 'CUSTOM-G' }, 'CNY', custom, true).text).toContain(t('gold.codePriority'));
  expect(instrumentHint(gold, 'CNY', null, false).text).toBe(t('gold.sourceUnknown'));
  const status: HoldingMarketStatus = {
    mode: 'missing_units', provider: 'xaus', autoSync: false, error: null,
    quoteDate: null, lastAttemptAt: null, lastSuccessAt: null,
  };
  expect(marketLabel(status, 'gold')).toBe(t('quotes.missingWeight'));
  expect(marketPresentation(status, 'gold', '2026-01-10', false)).toMatchObject({ action: 'units', button: t('quotes.fillWeight') });
  expect(marketPresentation({ ...status, mode: 'ready' }, 'gold', '2026-01-10', false)).toMatchObject({ action: 'sync' });
});

it('keeps gold manual with the switch off and explains per-gram pricing on custom feeds', () => {
  const gold = { type: 'gold', symbol: 'GOLD-G', exchange: '' } as const;
  const custom = { ...east, globalProvider: 'custom' } as const;
  expect(instrumentHint(gold, 'USD', { ...east, globalProvider: 'yahoo' }, false))
    .toEqual({ text: t('gold.manual'), suggestUnits: false });
  expect(instrumentHint(gold, 'USD', custom, false))
    .toEqual({ text: expect.stringContaining('USD per gram'), suggestUnits: true });
  setLocale('zh-CN');
  expect(instrumentHint(gold, 'CNY', custom, true))
    .toEqual({ text: expect.stringContaining('按克报价'), suggestUnits: false });
  expect(instrumentHint({ ...gold, symbol: '' }, 'CNY', custom, false).suggestUnits).toBe(false);
});

it('keeps unlinked bank holdings manual even with a custom feed', () => {
  const custom = { ...east, globalProvider: 'custom', autoSync: true } as const;
  for (const config of [east, custom, null]) {
    for (const symbol of ['', bank.symbol]) {
      expect(instrumentHint({ ...bank, symbol }, 'CNY', config, false)).toEqual({ text: '', suggestUnits: false });
      expect(instrumentHint({ ...bank, symbol }, 'USD', config, true)).toEqual({ text: '', suggestUnits: false });
    }
  }
  expect(instrumentHint({ ...bank, type: 'money_market' }, 'CNY', east, false))
    .toEqual({ text: t('quotes.manualOnly'), suggestUnits: false });
});

it('only suggests units when a price source matches the product, code, market and currency', () => {
  expect(instrumentHint(etf, 'CNY', null, false)).toEqual({ text: t('quotes.sourceUnknown'), suggestUnits: false });
  expect(instrumentHint(etf, 'CNY', { ...east, chinaEnabled: false }, false))
    .toEqual({ text: t('quotes.noSource'), suggestUnits: false });
  expect(instrumentHint({ ...etf, exchange: 'SZ' }, 'CNY', east, false))
    .toEqual({ text: t('quotes.noRoute'), suggestUnits: false });
  expect(instrumentHint(etf, 'USD', east, false).suggestUnits).toBe(false);
  expect(instrumentHint(etf, 'CNY', east, false))
    .toEqual({ text: expect.stringContaining('Eastmoney'), suggestUnits: true });
  expect(instrumentHint(etf, 'CNY', east, true))
    .toEqual({ text: expect.stringContaining('Update gain'), suggestUnits: false });
  expect(instrumentHint({ ...etf, currency: 'USD' }, 'CNY', east, false))
    .toEqual({ text: t('usd.noMarketAuto'), suggestUnits: false });
});

it('respects opt-in custom feeds, blank codes and scheduled updates', () => {
  const custom = { ...east, globalProvider: 'custom', autoSync: true } as const;
  const bond = { type: 'bond', symbol: 'BND', exchange: '' } as const;
  expect(instrumentHint({ ...bond, symbol: '' }, 'CNY', custom, false))
    .toEqual({ text: t('quotes.customCode'), suggestUnits: false });
  expect(instrumentHint(bond, 'CNY', custom, false).suggestUnits).toBe(true);
  expect(instrumentHint(bond, 'CNY', custom, true)).toEqual({
    text: t('quotes.readyAuto', { provider: t('market.provider.custom'), currency: 'CNY' }),
    suggestUnits: false,
  });
});
