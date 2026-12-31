import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSSRApp, effectScope, reactive, type EffectScope } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { BankPreview, BankProvider, CurrencyCode } from '@family-finance/shared';
import * as market from '../src/api/market';
import BankProductPreview from '../src/components/business/BankProductPreview.vue';
import BankWealthFields from '../src/components/business/BankWealthFields.vue';
import { setLocale, t } from '../src/i18n';
import { useBankProduct, type SavedBankLink } from '../src/views/holdings/useBankProduct';
import { instrumentCodes, instrumentHint } from '../src/views/holdings/instrumentForm';

const product = {
  ok: true, bank: 'icbc', salesCode: '23GS8689', name: 'Product A', currency: 'USD', prodRegCode: 'Z7000823001352',
  risk: 'PR1', style: 'Bond', issuer: 'Issuer A', subShareCodes: ['23G8689H', '23GS8689'], subShareCode: '23GS8689',
  date: '2026-12-29', unitPrice: '1.1348', usdCnyRate: '7.00',
} satisfies BankPreview;
const holding: SavedBankLink = { institutionId: 'id', salesCode: product.salesCode, type: 'usd_wealth' };
const savedHolding: SavedBankLink = { ...holding, bankProvider: 'icbc', bankProduct: product };
let scope: EffectScope;
beforeEach(() => {
  scope = effectScope();
  vi.useFakeTimers();
});
afterEach(() => {
  scope.stop();
  setLocale('en');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function form(existing?: SavedBankLink) {
  const input = reactive({
    institutionId: 'id', salesCode: existing?.salesCode ?? '', bank: 'icbc' as BankProvider | undefined,
    currency: 'USD' as CurrencyCode, available: true, existing,
  });
  return { ...scope.run(() => useBankProduct(input))!, input };
}

it('requires one code, debounces requests and exposes only the selected bank’s dated NAV', async () => {
  const lookup = vi.spyOn(market, 'previewBankProduct').mockResolvedValue({ ...product, previewId: 'created' });
  const f = form();
  expect(f.required.value && f.pending.value).toBe(true);
  f.input.salesCode = 'Wrong code';
  expect(f.invalid.value).toBe(true);
  await vi.advanceTimersByTimeAsync(600);
  f.input.salesCode = '23GS';
  await vi.advanceTimersByTimeAsync(300);
  f.input.salesCode = product.salesCode;
  expect(f.loading.value).toBe(true);
  await vi.advanceTimersByTimeAsync(600);
  expect(lookup.mock.calls).toEqual([['id', product.salesCode, expect.any(AbortSignal)]]);
  expect(f.pending.value).toBe(false);
  expect(f.provider.value).toBe('icbc');
  expect(f.previewId.value).toBe('created');
  expect(f.quote.value).toMatchObject({
    symbol: product.salesCode, unitPrice: product.unitPrice, date: product.date, usdCnyRate: product.usdCnyRate,
  });
  f.input.salesCode = '';
  expect(f.quote.value).toBeUndefined();
  expect(f.previewId.value).toBeUndefined();
  expect(f.provider.value).toBeNull();
});

it('does not send legacy codes or auto-convert a manual holding during edit', async () => {
  const lookup = vi.spyOn(market, 'previewBankProduct').mockResolvedValue(product);
  const f = form(holding);
  const legacy = form({ ...holding, salesCode: undefined });
  await vi.advanceTimersByTimeAsync(600);
  expect(lookup).not.toHaveBeenCalled();
  expect(f.direct.value || f.provider.value || f.pending.value).toBeFalsy();
  expect(legacy.required.value || legacy.pending.value).toBe(false);
  legacy.input.institutionId = 'different';
  expect(legacy.required.value && legacy.pending.value).toBe(true);
  f.lookup();
  await vi.advanceTimersByTimeAsync(600);
  expect(f.provider.value).toBe('icbc');
});

it('keeps a disabled or temporarily unavailable bank link until explicit unlinking', async () => {
  const lookup = vi.spyOn(market, 'previewBankProduct').mockRejectedValue(new Error('offline'));
  const f = form(savedHolding);
  expect(f.loading.value).toBe(true);
  expect(f.displayProduct.value).toEqual(product);
  f.input.available = false;
  f.input.bank = undefined;
  await vi.advanceTimersByTimeAsync(600);
  expect(lookup).not.toHaveBeenCalled();
  expect(f.provider.value).toBe('icbc');
  expect(f.displayProduct.value).toEqual(product);
  expect(f.product.value).toBeUndefined();
  expect(f.quote.value).toBeUndefined();
  expect(f.previewId.value).toBeUndefined();
  f.input.bank = 'icbc';
  f.input.available = true;
  await vi.advanceTimersByTimeAsync(600);
  expect(f.issue.value).toBe('unavailable');
  expect(f.provider.value).toBe('icbc');
  expect(f.pending.value).toBe(false);
  expect(f.displayProduct.value).toEqual(product);
  expect(f.quote.value).toBeUndefined();
  expect(f.previewId.value).toBeUndefined();
  f.useManual();
  expect(f.provider.value).toBeNull();
  expect(f.displayProduct.value).toBeUndefined();
});

it('reuses missing fields for the same product without treating the saved NAV as a new quote', async () => {
  const partial = {
    ...product, name: 'Updated', issuer: undefined, unitPrice: undefined, date: undefined, subShareCodes: [],
    subShareCode: undefined, previewId: 'updated',
  };
  vi.spyOn(market, 'previewBankProduct').mockResolvedValueOnce(partial)
    .mockResolvedValueOnce({ ...partial, prodRegCode: 'Z7000823001351', previewId: 'new-registration' });
  const f = form(savedHolding);
  await vi.advanceTimersByTimeAsync(600);
  expect(f.displayProduct.value).toMatchObject({
    name: partial.name, issuer: product.issuer, date: product.date, unitPrice: product.unitPrice,
    subShareCodes: product.subShareCodes, subShareCode: product.subShareCode,
  });
  expect(f.quote.value).toBeUndefined();
  expect(f.previewId.value).toBe('updated');
  f.lookup();
  await vi.advanceTimersByTimeAsync(600);
  expect(f.displayProduct.value?.issuer).toBeUndefined();
  expect(f.displayProduct.value?.unitPrice).toBeUndefined();
  expect(f.displayProduct.value?.subShareCodes).toEqual([]);
  expect(f.previewId.value).toBe('new-registration');
  f.useManual();
  expect(f.previewId.value).toBeUndefined();
  expect(f.displayProduct.value).toBeUndefined();
});

it('only displays saved details for the linked institution, distributor, currency and code', () => {
  const f = form(savedHolding);
  f.input.institutionId = 'other-id';
  expect(f.displayProduct.value).toBeUndefined();
  f.input.institutionId = 'id';
  f.input.bank = 'cmb';
  expect(f.displayProduct.value).toBeUndefined();
  f.input.bank = 'icbc';
  f.input.currency = 'CNY';
  expect(f.displayProduct.value).toBeUndefined();
  f.input.currency = 'USD';
  expect(f.displayProduct.value).toEqual(product);
  f.input.salesCode = 'ANOTHER';
  expect(f.displayProduct.value).toBeUndefined();
});

it('discards stale results after switching institutions and refuses a mismatched code', async () => {
  let resolve!: (data: BankPreview) => void;
  const lookup = vi.spyOn(market, 'previewBankProduct')
    .mockReturnValueOnce(new Promise(r => { resolve = r; }))
    .mockResolvedValueOnce({ ...product, bank: 'cmb', salesCode: 'NO_MATCH' });
  const f = form();
  f.input.salesCode = product.salesCode;
  await vi.advanceTimersByTimeAsync(600);
  f.input.bank = 'cmb';
  f.input.institutionId = 'other-bank';
  expect(lookup.mock.calls[0]![2].aborted).toBe(true);
  resolve(product);
  await vi.advanceTimersByTimeAsync(600);
  expect(f.product.value).toBeUndefined();
  expect(f.issue.value).toBe('invalid_symbol');
  expect(f.pending.value).toBe(true);
  f.useManual();
  expect(f.pending.value).toBe(false);
  expect(f.provider.value).toBeNull();
});

it('rejects a bank NAV in the wrong holding currency, then supports an explicit retry', async () => {
  vi.spyOn(market, 'previewBankProduct').mockResolvedValueOnce({ ok: false, error: 'quota' })
    .mockResolvedValue({ ...product, previewId: 'usd' });
  const f = form();
  f.input.currency = 'CNY';
  f.input.salesCode = product.salesCode;
  await vi.advanceTimersByTimeAsync(600);
  expect(f.issue.value).toBe('quota');
  f.lookup();
  await vi.advanceTimersByTimeAsync(600);
  expect(f.currencyConflict.value && f.pending.value).toBe(true);
  expect(f.quote.value).toBeUndefined();
  expect(f.previewId.value).toBeUndefined();
  expect(f.provider.value).toBeNull();
  f.input.currency = 'USD';
  expect(f.quote.value?.symbol).toBe(product.salesCode);
  expect(f.provider.value).toBe('icbc');
  expect(f.previewId.value).toBe('usd');
  f.input.institutionId = 'another-id';
  expect(f.previewId.value).toBeUndefined();
});

it('allows manual valuation without a code for unsupported institutions', async () => {
  const lookup = vi.spyOn(market, 'previewBankProduct');
  const f = form();
  f.input.bank = undefined;
  expect(f.required.value || f.pending.value).toBe(false);
  f.input.salesCode = product.salesCode;
  await vi.advanceTimersByTimeAsync(600);
  expect(lookup).not.toHaveBeenCalled();
});

it('retains the bank NAV and current shares during a registry retry and accepts only a matching list', async () => {
  vi.spyOn(market, 'previewBankProduct')
    .mockResolvedValueOnce({ ...product, shareLookupFailed: true, previewId: 'first' })
    .mockResolvedValueOnce({ ok: false, error: 'unavailable' })
    .mockResolvedValueOnce({ ...product, prodRegCode: 'Z7000823001351', subShareCodes: ['OTHER'] })
    .mockResolvedValueOnce({ ...product, subShareCodes: [...product.subShareCodes, '23G8689B'], unitPrice: '9.99', previewId: 'complete' });
  const f = form();
  f.input.salesCode = product.salesCode;
  await vi.advanceTimersByTimeAsync(600);
  const nav = f.quote.value;
  for (let i = 0; i < 3; i++) {
    expect(f.product.value?.shareLookupFailed).toBe(true);
    expect(f.previewId.value).toBe('first');
    f.lookup();
    expect(f.refreshingShares.value).toBe(true);
    expect(f.pending.value).toBe(false);
    expect(f.product.value?.subShareCodes).toEqual(product.subShareCodes);
    await vi.advanceTimersByTimeAsync(600);
    expect(f.quote.value).toBe(nav);
    expect(f.refreshingShares.value).toBe(false);
  }
  expect(f.product.value?.shareLookupFailed).toBe(false);
  expect(f.previewId.value).toBe('complete');
  expect(f.product.value?.subShareCodes).toEqual([...product.subShareCodes, '23G8689B']);
  f.input.salesCode = 'OTHER';
  expect(f.product.value).toBeUndefined();
});

it('never submits a previous exchange or a ChinaWealth share alongside a bank link', () => {
  const draft = {
    type: 'bank_wealth' as const, salesCode: ' 23gs8689 ', symbol: 'old', exchange: 'OLD',
    chinaWealthRegCode: 'Z7000823001352',
  };
  const bank = instrumentCodes(draft, 'icbc');
  expect(bank).toEqual({
    salesCode: '23GS8689', bankProvider: 'icbc', symbol: '', exchange: '', chinaWealthRegCode: '',
  });
  expect(instrumentCodes(draft, 'icbc', 'fresh')).toEqual({ ...bank, bankPreviewId: 'fresh' });
  expect(instrumentCodes(draft, null, 'stale')).not.toHaveProperty('bankPreviewId');
  expect(instrumentCodes({ ...draft, type: 'stock' }, 'icbc', 'stale')).not.toHaveProperty('bankPreviewId');
  expect(instrumentCodes(draft)).toMatchObject({ bankProvider: null, symbol: 'old', chinaWealthRegCode: draft.chinaWealthRegCode });
  const config = { bankEnabled: true, chinaEnabled: false, chinaWealthEnabled: false, globalProvider: 'off', autoSync: true } as const;
  const instrument = { ...bank, type: 'bank_wealth', currency: 'USD' } as const;
  expect(instrumentHint(instrument, 'CNY', config, false)).toEqual({ text: t('bankForm.needsUnits'), suggestUnits: true });
  expect(instrumentHint(instrument, 'CNY', config, true).text).toBe(t('bankForm.auto'));
  expect(instrumentHint(instrument, 'CNY', { ...config, autoSync: false }, true).text).toBe(t('bankForm.onDemand'));
});

it.each(['zh-CN', 'en'] as const)('renders product metadata, all share codes and dated NAV in %s', async locale => {
  setLocale(locale);
  const html = await renderToString(createSSRApp(BankProductPreview, { product }));
  for (const field of [product.name, product.prodRegCode, product.issuer, product.risk, product.style,
    product.currency, product.unitPrice, product.date, ...product.subShareCodes, t('bankForm.shares')]) {
    expect(html).toContain(field);
  }
  const missing = await renderToString(createSSRApp(BankProductPreview, {
    product: { ...product, issuer: undefined, style: undefined, risk: undefined, subShareCodes: [] },
  }));
  expect(missing).toContain(t('bankForm.unreported'));
  expect(missing).not.toContain('undefined');
});

it.each(['zh-CN', 'en'] as const)('shows saved product data in the disabled bank editor in %s', async locale => {
  setLocale(locale);
  const app = createSSRApp(BankWealthFields, {
    institutionId: 'id', currency: 'USD', existing: savedHolding, bankEnabled: false, available: false,
    wealthEnabled: false, salesCode: product.salesCode, registration: '', symbol: '',
  });
  for (const tag of ['el-form-item', 'el-input', 'el-button']) app.component(tag, { render: () => null });
  const html = await renderToString(app);
  for (const field of [t('bankForm.savedFields'), product.name, product.prodRegCode, product.unitPrice, product.date,
    ...product.subShareCodes]) expect(html).toContain(field);
});
