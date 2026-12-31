import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref, type EffectScope } from 'vue';
import type { BankMapping, ChinaWealthPreview } from '@family-finance/shared';
import * as holdings from '../src/api/holdings';
import * as market from '../src/api/market';
import { useBankSales } from '../src/views/holdings/useBankSales';

const mapping: BankMapping = {
  id: 'm', name: 'Fund', institutionId: 'bank', institutionName: 'Bank', salesCode: 'GY040220',
  chinaWealthRegCode: 'Z7000826001598', symbol: '26G2085H',
};
const product: ChinaWealthPreview = {
  ok: true, name: 'Fund', prodRegCode: mapping.chinaWealthRegCode, subShareCodes: ['26G2085F', '26G2085H'],
};
let formScope: EffectScope;
function form(initial: Partial<BankMapping> = {}, active = true) {
  const bank = ref(mapping.institutionId);
  const sales = ref(initial.salesCode ?? '');
  const registration = ref(initial.chinaWealthRegCode ?? '');
  const symbol = ref(initial.symbol ?? '');
  const enabled = ref(active);
  const salesLink = formScope.run(() => useBankSales(bank, sales, registration, symbol, enabled))!;
  return { ...salesLink, bank, sales, registration, symbol, enabled };
}
beforeEach(() => {
  formScope = effectScope();
  vi.useFakeTimers();
});
afterEach(() => {
  formScope.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('lets a linked holding gain a sales code without a new lookup or a household suggestion', async () => {
  const preview = vi.spyOn(market, 'previewChinaWealth').mockResolvedValue(product);
  vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({ items: [] });
  const editor = form({ chinaWealthRegCode: mapping.chinaWealthRegCode, symbol: mapping.symbol });
  editor.sales.value = mapping.salesCode;
  expect(editor.pending.value).toBe(false);
  await vi.advanceTimersByTimeAsync(350);
  expect(preview).not.toHaveBeenCalled();
  expect(editor.link.unchanged.value).toBe(true);
  expect(editor.pending.value).toBe(false);
  expect(editor.canRemember.value).toBe(true);
  expect(editor.rememberBankMapping.value).toBe(false);

  await editor.lookup();
  expect(editor.link.selected.value).toBe(mapping.symbol);
  expect(editor.pending.value).toBe(false);
  expect(editor.rememberBankMapping.value).toBe(false);
  editor.remember.value = true;
  expect(editor.rememberBankMapping.value).toBe(true);
  editor.registration.value = 'Z7001626000529';
  expect(editor.pending.value).toBe(true);
  expect(editor.rememberBankMapping.value).toBe(false);
  editor.registration.value = mapping.chinaWealthRegCode;
  expect(editor.pending.value).toBe(false);
  expect(editor.remember.value).toBe(false);
});

it('allows sharing later and only hides the option for an exact household match', async () => {
  vi.spyOn(holdings, 'fetchBankMappings')
    .mockResolvedValueOnce({ items: [{ ...mapping, symbol: '26G2085F' }] })
    .mockResolvedValueOnce({ items: [mapping] });
  const editor = form(mapping);
  await vi.advanceTimersByTimeAsync(350);
  expect(editor.canRemember.value).toBe(true);
  editor.remember.value = true;
  expect(editor.rememberBankMapping.value).toBe(true);
  editor.retry.value++;
  await vi.advanceTimersByTimeAsync(350);
  expect(editor.saved.value).toBe(true);
  expect(editor.canRemember.value).toBe(false);
  expect(editor.rememberBankMapping.value).toBe(false);
  expect(editor.pending.value).toBe(false);
});

it('debounces household-only suggestions and verifies the exact chosen share with the registration alone', async () => {
  const other = { ...mapping, id: 'second', symbol: '26G2085F' };
  const search = vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({ items: [other, mapping] });
  const preview = vi.spyOn(market, 'previewChinaWealth').mockResolvedValue(product);
  const editor = form();
  editor.sales.value = 'GY';
  await vi.advanceTimersByTimeAsync(250);
  editor.sales.value = mapping.salesCode;
  await vi.advanceTimersByTimeAsync(350);
  expect(search.mock.calls).toEqual([[mapping.institutionId, mapping.salesCode]]);
  expect(editor.matches.value).toEqual([other, mapping]);
  expect(preview).not.toHaveBeenCalled();
  expect(editor.registration.value).toBe('');
  expect(editor.symbol.value).toBe('');
  await editor.verify(editor.matches.value[1]!);
  expect(preview.mock.calls).toEqual([[mapping.chinaWealthRegCode, 'CNY']]);
  expect(editor.symbol.value).toBe(mapping.symbol);
  expect(editor.verified.value).toBe(true);
  expect(editor.pending.value).toBe(false);
  editor.symbol.value = other.symbol;
  expect(editor.saved.value).toBe(true);
  expect(editor.canRemember.value).toBe(false);
  expect(editor.pending.value).toBe(false);
  editor.bank.value = 'another';
  expect(editor.pending.value).toBe(false);
  expect(editor.canRemember.value).toBe(true);
  expect(editor.rememberBankMapping.value).toBe(false);
});

it('refuses to auto-select a different sole share even on retry and allows explicit correction', async () => {
  vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({ items: [mapping] });
  vi.spyOn(market, 'previewChinaWealth').mockResolvedValue({ ...product, subShareCodes: ['26G2085F'] });
  const editor = form({ salesCode: mapping.salesCode });
  await vi.advanceTimersByTimeAsync(350);
  await editor.verify(editor.matches.value[0]!);
  expect(editor.mismatch.value).toBe(true);
  await editor.lookup();
  expect(editor.symbol.value).toBe('');
  expect(editor.pending.value).toBe(true);
  editor.symbol.value = '26G2085F';
  expect(editor.canRemember.value).toBe(true);
  expect(editor.rememberBankMapping.value).toBe(false);
  expect(editor.pending.value).toBe(false);
});

it('rejects invalid sales codes but allows valid edits with the feed off and resets sharing on bank changes', async () => {
  const search = vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({ items: [] });
  const editor = form(mapping, false);
  expect(editor.pending.value).toBe(false);
  editor.sales.value = 'WRONG CODE';
  expect(editor.invalid.value).toBe(true);
  expect(editor.pending.value).toBe(true);
  editor.sales.value = 'GY040222';
  await vi.advanceTimersByTimeAsync(400);
  expect(search).not.toHaveBeenCalled();
  expect(editor.symbol.value).toBe(mapping.symbol);
  expect(editor.registration.value).toBe(mapping.chinaWealthRegCode);
  expect(editor.pending.value).toBe(false);
  expect(editor.canRemember.value).toBe(true);
  editor.remember.value = true;
  editor.bank.value = 'another';
  expect(editor.rememberBankMapping.value).toBe(false);
  expect(editor.pending.value).toBe(false);
  editor.sales.value = '';
  expect(editor.canRemember.value).toBe(false);
  expect(editor.pending.value).toBe(false);
});

it('keeps typed product codes and excludes results for another bank or code', async () => {
  const preview = vi.spyOn(market, 'previewChinaWealth');
  vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({
    items: [mapping, { ...mapping, institutionId: 'wrong' }, { ...mapping, salesCode: 'OTHER' }],
  });
  const editor = form({ salesCode: mapping.salesCode, symbol: 'legacy' });
  await vi.advanceTimersByTimeAsync(350);
  expect(editor.matches.value).toEqual([mapping]);
  await editor.verify(editor.matches.value[0]!);
  expect(preview).not.toHaveBeenCalled();
  expect(editor.symbol.value).toBe('legacy');
  expect(editor.registration.value).toBe('');
  expect(editor.pending.value).toBe(false);
});

it('ignores late search results after a bank change and permits manual entry on errors', async () => {
  let resolve!: (data: { items: BankMapping[] }) => void;
  vi.spyOn(holdings, 'fetchBankMappings')
    .mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockRejectedValueOnce(new Error('offline'));
  const editor = form({ salesCode: mapping.salesCode });
  await vi.advanceTimersByTimeAsync(350);
  editor.bank.value = 'new-bank';
  await vi.advanceTimersByTimeAsync(350);
  resolve({ items: [mapping] });
  await nextTick();
  expect(editor.state.value).toBe('failed');
  expect(editor.matches.value).toEqual([]);
  expect(editor.pending.value).toBe(false);
});

it('ignores a stale ChinaWealth verification after the sales code changes', async () => {
  let resolve!: (data: ChinaWealthPreview) => void;
  vi.spyOn(holdings, 'fetchBankMappings').mockResolvedValue({ items: [mapping] });
  vi.spyOn(market, 'previewChinaWealth').mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const editor = form({ salesCode: mapping.salesCode });
  await vi.advanceTimersByTimeAsync(350);
  const verifying = editor.verify(editor.matches.value[0]!);
  await nextTick();
  editor.sales.value = 'OTHER';
  resolve(product);
  await verifying;
  expect(editor.link.product.value).toBeUndefined();
  expect(editor.symbol.value).toBe('');
  expect(editor.verified.value).toBe(false);
});
