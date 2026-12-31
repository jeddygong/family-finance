import { describe, expect, it, vi } from 'vitest';
import { fetchMarketQuotes, previewBankProduct, type ProviderInput } from '../../src';
import { bankDetails } from '../../src/providers/banks';
import { bankCurrency, normalizeBankProduct } from '../../src/providers/banks/normalize';
import type { BankProviderData } from '../../src/providers/banks/types';

const date = '2026-12-30';
const nav = { date, unitPrice: '1.0100' };
const product: BankProviderData = { name: 'Product', currency: 'CNY', subShareCodes: [], navs: [nav] };
const input: ProviderInput = {
  provider: 'banks', request: { symbol: 'IC001', exchange: 'icbc', currency: 'CNY', date },
  now: new Date('2026-12-30T04:00:00Z'),
};

describe('shared bank validation', () => {
  it('compares exact decimals independently of scale, retaining the reported precision in either order', () => {
    const short = { date, unitPrice: '1.01' };
    for (const navs of [[short, nav], [nav, short]]) {
      expect(normalizeBankProduct({ ...product, navs }, date).navs).toEqual([nav]);
    }
    for (const price of ['1.01000001', '1.02', '', '0', '-1', '1.010000001']) {
      const navs = [nav, { date, unitPrice: price }];
      expect(() => normalizeBankProduct({ ...product, navs }, date)).toThrow('invalid_data');
    }
  });

  it('preserves a dated omission, orders disclosures and ignores future values', () => {
    const gap = { date: '2026-12-29', unitPrice: '' };
    const navs = [nav, gap, gap, { date: '2026-12-31', unitPrice: '0' }];
    expect(normalizeBankProduct({ ...product, navs }, date).navs).toEqual([gap, nav]);
    expect(() => normalizeBankProduct({ ...product, navs: [{ ...nav, date: '2026-02-29' }] }, date))
      .toThrow('invalid_data');
  });

  it('uses the same registration format as ChinaWealth without losing an independent price', () => {
    for (const prodRegCode of ['ABCDEF', 'N/A', 'Z70000000000001']) {
      const result = normalizeBankProduct({ ...product, prodRegCode, issuer: '<invalid>' }, date);
      expect(result.prodRegCode).toBeUndefined();
      expect(result.issuer).toBeUndefined();
      expect(result.navs).toEqual([nav]);
    }
    expect(normalizeBankProduct({ ...product, prodRegCode: ' z7000823001352 ' }, date).prodRegCode)
      .toBe('Z7000823001352');
    expect(() => normalizeBankProduct({ ...product, subShareCode: 'OTHER' }, date)).toThrow('invalid_data');
  });

  it('only accepts explicit currency labels', () => {
    for (const label of ['人民币', '人民币元', '元', 'cny']) expect(bankCurrency(label)).toBe('CNY');
    for (const label of ['美元', 'USD']) expect(bankCurrency(label)).toBe('USD');
    for (const label of ['美元债', 'USD/CNY', 'EUR', '']) expect(() => bankCurrency(label)).toThrow('currency');
  });

  it('rejects unknown adapters before I/O', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const exchange of ['unknown', 'constructor', 'toString']) {
      const invalid = { ...input, fetcher, request: { ...input.request, exchange } };
      await expect(previewBankProduct(invalid)).rejects.toMatchObject({ code: 'invalid_symbol' });
      await expect(fetchMarketQuotes(invalid)).rejects.toMatchObject({ code: 'invalid_symbol' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});

it('uses the same latest NAV for an unordered paginated CLI response, form and daily sync', async () => {
  const fetcher: typeof fetch = async (url, options) => {
    const ok = (data: object) => Response.json({ code: 0, data });
    if (String(url).endsWith('/productList')) {
      return ok({ list: [{ prodId: 'IC001', prodName: 'Example', currency: '人民币' }] });
    }
    if (String(url).endsWith('/pageReport')) return ok({ list: [] });
    if (!String(url).endsWith('/getNetValue')) throw new Error('Unexpected request');
    const { pageIndex, pageSize } = JSON.parse(String(options?.body));
    const rows = [
      { workDate: '2026-12-28', tableType: 4, value: '1.00' },
      { workDate: date, tableType: 4, value: '1.01' },
      { workDate: '2026-12-29', tableType: 4, value: null },
      { workDate: date, tableType: 4, value: '1.0100' },
    ];
    return pageSize === 500
      ? ok({ pages: 2, list: pageIndex === 1 ? rows.slice(0, 2) : rows.slice(2) })
      : ok({ list: rows });
  };
  const query = { ...input, fetcher };
  const cli = await bankDetails(query, true);
  expect(cli.preview).toEqual(await previewBankProduct(query));
  expect(cli.preview).toMatchObject(nav);
  expect(cli.preview).not.toHaveProperty('history');
  expect(cli.history?.[0]?.date).toBe(date);
  expect(cli.history?.at(-1)?.date).toBe('2026-12-28');
  const quotes = await fetchMarketQuotes(query);
  expect(quotes).toHaveLength(2);
  expect(quotes.at(-1)).toMatchObject({ ...nav, previousQuoteDate: null });
});
