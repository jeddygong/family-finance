import { afterEach, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import type { ChinaWealthPreview, HoldingMarketStatus } from '@family-finance/shared';
import * as marketApi from '../src/api/market';
import { setLocale, t } from '../src/i18n';
import { instrumentHint } from '../src/views/holdings/instrumentForm';
import { marketLabel, marketPresentation } from '../src/views/holdings/marketDisplay';
import { useChinaWealthLink } from '../src/views/holdings/useChinaWealthLink';

const code = 'Z7001626000529';
const product: ChinaWealthPreview = { ok: true, prodRegCode: code, name: 'Test bank', subShareCodes: ['133064AM', '133064A'] };

function form(oldSymbol = '', oldCode = '', source = true) {
  const symbol = ref(oldSymbol);
  const registration = ref(oldCode);
  const enabled = ref(source);
  const scope = effectScope();
  const link = scope.run(() => useChinaWealthLink(registration, symbol, enabled))!;
  return { ...link, symbol, registration, enabled, scope };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLocale('en');
});

it('sends only the registration first and the exact selected class for the NAV', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(product))
    .mockResolvedValueOnce(Response.json({ ok: false, error: 'no_data' }));
  vi.stubGlobal('fetch', fetch);
  await marketApi.previewChinaWealth(code);
  await marketApi.previewChinaWealthNav(code, '133064A');
  expect(fetch.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)])).toEqual([
    ['/api/market/chinawealth-preview', 'POST', { prodRegCode: code }],
    ['/api/market/chinawealth-preview', 'POST', { prodRegCode: code, subShareCode: '133064A' }],
  ]);
});

it('sends the USD quote currency for both lookups and discards results after a currency switch', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(product))
    .mockResolvedValueOnce(Response.json({ ok: false, error: 'no_data' }));
  vi.stubGlobal('fetch', fetch);
  const scope = effectScope();
  const currency = ref<'CNY' | 'USD'>('USD');
  const editor = scope.run(() => useChinaWealthLink(ref(code), ref('133064A'), ref(true), currency))!;
  await editor.lookup();
  await marketApi.previewChinaWealthNav(code, editor.selected.value, currency.value);
  expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
    { prodRegCode: code, currency: 'USD' }, { prodRegCode: code, subShareCode: '133064A', currency: 'USD' },
  ]);
  currency.value = 'CNY';
  expect(editor.selected.value).toBe('');
  expect(editor.unchanged.value).toBe(false);
  expect(editor.pending.value).toBe(true);
  scope.stop();
});

it('looks up only an explicitly submitted registration and leaves multiple classes unselected', async () => {
  const request = vi.spyOn(marketApi, 'previewChinaWealth').mockResolvedValue(product);
  const editor = form();
  editor.registration.value = '133064A';
  await editor.lookup();
  editor.registration.value = code;
  expect(request).not.toHaveBeenCalled();
  await editor.lookup();
  expect(request.mock.calls).toEqual([[code, 'CNY']]);
  expect(editor.product.value?.name).toBe(product.name);
  expect(editor.selected.value).toBe('');
  expect(editor.pending.value).toBe(true);
  editor.symbol.value = '133064A';
  expect(editor.selected.value).toBe('133064A');
  expect(editor.pending.value).toBe(false);
  editor.registration.value = '';
  expect(editor.product.value).toBeUndefined();
  expect(editor.symbol.value).toBe('133064A');
  expect(editor.pending.value).toBe(false);
  editor.scope.stop();
});

it('confirms a previously manual share code exactly and never matches by prefix', async () => {
  const request = vi.spyOn(marketApi, 'previewChinaWealth').mockResolvedValue(product);
  const editor = form('133064A');
  expect(editor.pending.value).toBe(false);
  expect(request).not.toHaveBeenCalled();
  editor.registration.value = code;
  expect(editor.pending.value).toBe(true);
  await editor.lookup();
  expect(editor.selected.value).toBe('133064A');
  request.mockResolvedValueOnce({ ...product, subShareCodes: ['133064AM'] });
  await editor.lookup();
  expect(editor.symbol.value).toBe('133064A');
  expect(editor.selected.value).toBe('');
  expect(editor.pending.value).toBe(true);
  editor.scope.stop();
});

it('fills a unique share code and rejects a response for another registration', async () => {
  const request = vi.spyOn(marketApi, 'previewChinaWealth')
    .mockResolvedValueOnce({ ...product, prodRegCode: 'Z0000000000001', subShareCodes: ['133064A'] })
    .mockResolvedValueOnce({ ...product, subShareCodes: ['133064A'] });
  const editor = form();
  editor.registration.value = code;
  await editor.lookup();
  expect(editor.result.value).toEqual({ ok: false, error: 'invalid_data' });
  expect(editor.symbol.value).toBe('');
  await editor.lookup();
  expect(request).toHaveBeenCalledTimes(2);
  expect(editor.symbol.value).toBe('133064A');
  expect(editor.pending.value).toBe(false);
  editor.scope.stop();
});

it('preserves an existing link without requesting a quote while disabled or on edit', async () => {
  const request = vi.spyOn(marketApi, 'previewChinaWealth');
  const editor = form('133064A', code, false);
  await editor.lookup();
  expect(editor.pending.value).toBe(false);
  editor.enabled.value = true;
  expect(editor.unchanged.value).toBe(true);
  expect(request).not.toHaveBeenCalled();
  editor.scope.stop();
});

it.each(['change', 'close', 'disable'])('ignores a late lookup on %s', async (action) => {
  let resolve!: (response: ChinaWealthPreview) => void;
  const request = vi.spyOn(marketApi, 'previewChinaWealth').mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const editor = form();
  editor.registration.value = code;
  const pending = editor.lookup();
  await editor.lookup();
  expect(request).toHaveBeenCalledOnce();
  if (action === 'change') editor.registration.value = 'Z0000000000002';
  if (action === 'close') editor.scope.stop();
  if (action === 'disable') editor.enabled.value = false;
  resolve({ ...product, subShareCodes: ['133064AM'] });
  await pending;
  expect(editor.symbol.value).toBe('');
  expect(editor.product.value).toBeUndefined();
  editor.scope.stop();
});

it.each(['en', 'zh-CN'] as const)('offers NAV actions to linked CNY and USD bank holdings in %s', language => {
  setLocale(language);
  const bank = { type: 'bank_wealth', symbol: '133064A', exchange: '', chinaWealthRegCode: code } as const;
  const enabled = { chinaEnabled: false, chinaWealthEnabled: true, globalProvider: 'off', autoSync: false } as const;
  expect(instrumentHint(bank, 'CNY', enabled, false)).toEqual({ text: t('wealth.needUnits'), suggestUnits: true });
  expect(instrumentHint(bank, 'CNY', enabled, true).text).toBe(t('wealth.readyManual'));
  expect(instrumentHint(bank, 'CNY', { ...enabled, autoSync: true }, true).text).toBe(t('wealth.readyAuto'));
  expect(instrumentHint({ ...bank, chinaWealthRegCode: '' }, 'CNY', enabled, false).suggestUnits).toBe(false);
  expect(instrumentHint({ ...bank, currency: 'USD' }, 'CNY', enabled, false).suggestUnits).toBe(true);
  expect(instrumentHint({ ...bank, type: 'usd_wealth', currency: 'USD' }, 'CNY', enabled, true).text).toBe(t('wealth.readyManual'));
  const status: HoldingMarketStatus = {
    mode: 'ready', provider: 'chinawealth', autoSync: false, error: null,
    quoteDate: '2026-12-29', lastAttemptAt: null, lastSuccessAt: null,
  };
  expect(marketLabel(status)).toBe(language === 'en' ? 'ChinaWealth' : '中国理财网');
  expect(marketPresentation(status, 'bank_wealth', '2026-12-30', true))
    .toMatchObject({ label: t('quotes.waitingNav'), action: 'sync' });
  expect(marketPresentation(status, 'usd_wealth', '2026-12-30', true))
    .toMatchObject({ label: t('quotes.waitingNav'), action: 'sync' });
  expect(marketPresentation({ ...status, mode: 'missing_units' }, 'bank_wealth', '2026-12-30', true))
    .toMatchObject({ action: 'units' });
});
