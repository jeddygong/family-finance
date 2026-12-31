import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectScope, nextTick, type EffectScope } from 'vue';
import type { ChinaLookupResult } from '@family-finance/shared';
import * as market from '../src/api/market';
import type { ChinaProvider } from '../src/views/settings/marketSettings';
import { useChinaLookup } from '../src/views/settings/useChinaLookup';

const quote = {
  ok: true, kind: 'quote', symbol: '019662', unitPrice: '1.0420', date: '2026-05-08', currency: 'CNY',
} satisfies ChinaLookupResult;
const registry = {
  ok: true, kind: 'shares', prodRegCode: 'Z7001626000529', name: 'Product A', subShareCodes: ['133064AM', '133064A'],
} satisfies ChinaLookupResult;

let scope: EffectScope;
beforeEach(() => {
  scope = effectScope();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  scope.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(provider: ChinaProvider, cmbAvailable = true) {
  const activity = vi.fn();
  return { ...scope.run(() => useChinaLookup(provider, cmbAvailable, activity))!, activity };
}

it('opens without a request and posts only the selected bank and normalized code on submit', async () => {
  const product = {
    ok: true, bank: 'cmb', salesCode: '133064A', currency: 'CNY', name: 'Product A',
    subShareCodes: [], unitPrice: '1.0643', date: quote.date,
  };
  const request = vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, kind: 'bank', product }));
  const dialog = open('banks');
  expect(dialog.bank.value).toBe('cmb');
  dialog.code.value = ' 133064a ';
  await nextTick();
  expect(request).not.toHaveBeenCalled();
  await dialog.submit();
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe('/api/market/china-lookup');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({ provider: 'banks', bank: 'cmb', salesCode: '133064A' });
  expect(dialog.result.value).toEqual({ ok: true, kind: 'bank', product });
  dialog.bank.value = 'icbc';
  await nextTick();
  expect(dialog.result.value).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(1);
  expect(dialog.activity).toHaveBeenCalledTimes(1);
});

it('defaults to ICBC without CMB credentials and reports unavailable data without a sample price', async () => {
  const lookup = vi.spyOn(market, 'lookupChinaQuote').mockResolvedValue({ ok: false, error: 'no_data' });
  const dialog = open('banks', false);
  expect(dialog.bank.value).toBe('icbc');
  dialog.code.value = '../bad';
  await dialog.submit();
  expect(lookup).not.toHaveBeenCalled();
  dialog.code.value = '23gs8689';
  await dialog.submit();
  expect(lookup).toHaveBeenCalledWith({ provider: 'banks', bank: 'icbc', salesCode: '23GS8689' }, expect.any(AbortSignal));
  expect(dialog.error.value).toBe('market.error.no_data');
  expect(dialog.result.value).toBeUndefined();
  expect(dialog.activity).toHaveBeenCalledTimes(1);
});

it('validates six digits and the listing type locally, preserving leading zeroes on each fresh query', async () => {
  const lookup = vi.spyOn(market, 'lookupChinaQuote').mockResolvedValue(quote);
  const dialog = open('eastmoney');
  dialog.code.value = '01966';
  await dialog.submit();
  expect(lookup).not.toHaveBeenCalled();
  dialog.code.value = quote.symbol;
  await dialog.submit();
  lookup.mockResolvedValue({ ...quote, unitPrice: '1.0520' });
  await dialog.submit();
  expect(lookup.mock.calls.map(([input]) => input)).toEqual(Array(2).fill({
    provider: 'eastmoney', type: 'fund', symbol: '019662',
  }));
  expect(dialog.result.value).toMatchObject({ unitPrice: '1.0520' });
  dialog.type.value = 'stock';
  dialog.code.value = '510300';
  await dialog.submit();
  expect(dialog.result.value).toBeUndefined();
  expect(lookup).toHaveBeenCalledTimes(2);
  for (const [type, symbol] of [['stock', '000001'], ['etf', '510300']] as const) {
    dialog.type.value = type;
    dialog.code.value = symbol;
    lookup.mockResolvedValue({ ...quote, symbol });
    await dialog.submit();
    expect(lookup).toHaveBeenLastCalledWith({ provider: 'eastmoney', type, symbol }, expect.any(AbortSignal));
  }
  expect(dialog.activity).toHaveBeenCalledTimes(4);
});

it('ignores a late response after changing codes and cancels the active request on close', async () => {
  let finish!: (value: ChinaLookupResult) => void;
  const lookup = vi.spyOn(market, 'lookupChinaQuote')
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ ...quote, symbol: '000001' })
    .mockResolvedValueOnce({ ok: false, error: 'restricted' });
  const dialog = open('eastmoney');
  dialog.code.value = quote.symbol;
  const first = dialog.submit();
  expect(dialog.loading.value).toBe(true);
  await dialog.submit();
  expect(lookup).toHaveBeenCalledTimes(1);
  dialog.code.value = '000001';
  await nextTick();
  expect(lookup.mock.calls[0]![1].aborted).toBe(true);
  await dialog.submit();
  finish(quote);
  await first;
  expect(dialog.result.value).toMatchObject({ symbol: '000001' });
  const pending = dialog.submit();
  dialog.cancel();
  await pending;
  expect(lookup.mock.calls[2]![1].aborted).toBe(true);
  expect(dialog.error.value).toBeUndefined();
  expect(dialog.loading.value).toBe(false);
});

it('reports quota and missing bank credentials without revealing raw responses or keeping stale results', async () => {
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ message: 'provider response' }, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ ok: false, error: 'invalid_key' }));
  const dialog = open('banks');
  dialog.code.value = '133064A';
  await dialog.submit();
  expect(dialog.error.value).toBe('market.error.quota');
  await dialog.submit();
  expect(dialog.error.value).toBe('market.lookup.cmbKey');
  expect(dialog.result.value).toBeUndefined();
  expect(dialog.activity).toHaveBeenCalledTimes(2);
});

it.each([
  ['banks', '133064A', 'market.lookup.wrongBank'],
  ['chinawealth', registry.prodRegCode, 'market.lookup.wrongShare'],
  ['eastmoney', quote.symbol, 'market.lookup.wrongType'],
] as const)('points to the relevant fields when %s rejects a code', async (source, code, expected) => {
  vi.spyOn(market, 'lookupChinaQuote').mockResolvedValue({ ok: false, error: 'invalid_symbol' });
  const dialog = open(source);
  dialog.code.value = code;
  await dialog.submit();
  expect(dialog.error.value).toBe(expected);
});

it('queries only the selected share in the requested currency and resets it when the currency changes', async () => {
  const lookup = vi.spyOn(market, 'lookupChinaQuote').mockResolvedValueOnce(registry)
    .mockResolvedValueOnce({ ...quote, symbol: '133064A', currency: 'USD' });
  const dialog = open('chinawealth');
  dialog.currency.value = 'USD';
  dialog.code.value = registry.prodRegCode.toLowerCase();
  await dialog.submit();
  expect(dialog.shares.value).toMatchObject(registry);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(dialog.result.value).toBeUndefined();
  await dialog.chooseShare('UNKNOWN');
  expect(lookup).toHaveBeenCalledTimes(1);
  await dialog.chooseShare('133064A');
  const input = { provider: 'chinawealth', prodRegCode: registry.prodRegCode, currency: 'USD' };
  expect(lookup.mock.calls.map(([body]) => body)).toEqual([input, { ...input, subShareCode: '133064A' }]);
  expect(dialog.result.value).toMatchObject({ symbol: '133064A', currency: 'USD' });
  dialog.currency.value = 'CNY';
  await nextTick();
  expect(dialog.shares.value).toBeUndefined();
  expect(dialog.result.value).toBeUndefined();
  expect(dialog.share.value).toBeFalsy();
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('fetches a single share automatically and never guesses a NAV for an empty list', async () => {
  const lookup = vi.spyOn(market, 'lookupChinaQuote')
    .mockResolvedValueOnce({ ...registry, subShareCodes: ['133064A'] })
    .mockResolvedValueOnce({ ...quote, symbol: '133064A' })
    .mockResolvedValueOnce({ ...registry, subShareCodes: [] });
  const dialog = open('chinawealth');
  dialog.code.value = registry.prodRegCode;
  await dialog.submit();
  expect(dialog.result.value).toMatchObject({ symbol: '133064A' });
  expect(lookup).toHaveBeenCalledTimes(2);
  const fresh = open('chinawealth');
  fresh.code.value = registry.prodRegCode;
  await fresh.submit();
  expect(lookup).toHaveBeenCalledTimes(3);
  expect(fresh.result.value).toBeUndefined();
  expect(fresh.shares.value?.subShareCodes).toEqual([]);
});
