import { afterEach, expect, it } from 'vitest';
import type { HoldingMarketStatus } from '@family-finance/shared';
import { setLocale, t } from '../src/i18n';
import { marketLabel, syncFeedback } from '../src/views/holdings/marketDisplay';
import { instrumentHint } from '../src/views/holdings/instrumentForm';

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
    .toEqual({ text: expect.stringContaining('Refresh prices'), suggestUnits: false });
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
