import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { HoldingMarketStatus } from '@family-finance/shared';
import * as marketApi from '../src/api/market';
import { useUiStore } from '../src/stores/ui';
import { useMarketSync } from '../src/views/holdings/useMarketSync';
import { setLocale, t } from '../src/i18n';
import { marketLabel, marketPresentation, syncFeedback } from '../src/views/holdings/marketDisplay';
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

it('keeps gold manual for built-in feeds and explains per-gram pricing on custom feeds', () => {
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

it('never prompts for bank quotes or units, even with a custom feed', () => {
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
