import { describe, expect, it, vi } from 'vitest';
import { fetchMarketQuotes, previewBankProduct, quoteIdentity, type ProviderInput } from '../../src';

const request = { symbol: 'ZYD3202A', currency: 'USD', exchange: 'cmb', date: '2026-12-31' } as const;
const info = {
  prdCode: request.symbol, prdName: 'Example product', currency: '美元', comNam: 'Example issuer',
  risk: 'R2', style: 'Fixed income', regCode: 'Z7001024000135', isSA: '1', funCod: request.symbol, saaCod: 'D07',
};
const nav = { zripInn: request.symbol, zripNbr: request.symbol, zsaaCod: 'D07', znavDat: '20261230', znavVal: '1.1150150' };
const body = (value: unknown) => Response.json({ returnCode: 'SUC0000', body: value });

function fixture(products: object[] = [info], data: object[] = [nav]) {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes('ProductInfo/') ? body(products) : body({ data }));
  const input: ProviderInput = {
    provider: 'banks', now: new Date('2026-12-31T02:00:00Z'), request,
    cmbAuthSn: Buffer.from('0123456789abcdef').toString('base64'), fetcher,
  };
  return { input, fetcher };
}

describe('CMB distributor lookup', () => {
  it('routes by bank and sales code, validates date and filters future prices without using cumulative NAV', async () => {
    const { input, fetcher } = fixture([info], [
      { ...nav, znavDat: '20270101' }, { ...nav, znavCtl: '50' }, { ...nav, znavDat: '20261228', znavVal: '1.1' },
    ]);
    const preview = await previewBankProduct(input);
    expect(preview).toMatchObject({
      ok: true, bank: 'cmb', name: info.prdName, currency: 'USD', prodRegCode: info.regCode,
      salesCode: request.symbol, issuer: info.comNam, risk: info.risk, style: info.style, subShareCodes: [],
      unitPrice: nav.znavVal, date: '2026-12-30',
    });
    expect(JSON.stringify(preview)).not.toContain(input.cmbAuthSn);
    expect(fetcher.mock.calls[1]?.[0]).toMatch(/getSAValueByPage$/);
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({
      saaCod: 'D07', funCod: request.symbol, pageIndex: 1, pageSize: 30,
    });
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit', method: 'POST' });
    expect((await fetchMarketQuotes(input)).at(-1)).toMatchObject({
      provider: 'banks', exchange: 'cmb', unitPrice: nav.znavVal, date: '2026-12-30', previousQuoteDate: '2026-12-28',
    });
    expect(quoteIdentity('banks', { type: 'usd_wealth', bankProvider: 'cmb', salesCode: request.symbol, symbol: '', exchange: '' }))
      .toEqual({ symbol: request.symbol, exchange: 'cmb' });
  });

  it('supports non-agency records and does not infer a share class from the sales code', async () => {
    const { input, fetcher } = fixture([{ ...info, isSA: '0', currency: '人民币' }],
      [{ prdCode: request.symbol, valueDate: '2026-12-28', unitNetValue: '1.2' }]);
    expect(await previewBankProduct(input)).toMatchObject({ unitPrice: '1.2', currency: 'CNY', subShareCodes: [] });
    expect(fetcher.mock.calls[1]?.[0]).toMatch(/getProductValueByPage$/);
    await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code: 'currency' });
  });

  it('distinguishes an empty search, ambiguous matches, an invalid body and a failed lookup', async () => {
    for (const [response, code] of [
      [body([]), 'no_data'],
      [body([{ ...info, prdCode: 'OTHER' }]), 'no_data'],
      [body([info, info]), 'invalid_symbol'],
      [body({}), 'invalid_data'],
      [body([{}]), 'invalid_data'],
      [Response.json({ returnCode: 'TEMP_FAIL' }), 'unavailable'],
      [Response.json({ returnCode: 429 }), 'quota'],
      [Response.json({ returnCode: '401' }), 'invalid_key'],
      [new Response('invalid json'), 'invalid_data'],
      [new Response('', { status: 429 }), 'quota'],
      [new Response('', { status: 403 }), 'restricted'],
    ] as const) {
      const { input, fetcher } = fixture();
      fetcher.mockResolvedValueOnce(response);
      await expect(previewBankProduct(input)).rejects.toMatchObject({ code });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('only fetches NAVs after verifying the product and its agency flag', async () => {
    for (const patch of [{ isSA: 'junk' }, { isSA: 2 }, { isSA: null }, { funCod: '' }, { saaCod: ' ' }, { prdName: '' }]) {
      const { input, fetcher } = fixture([{ ...info, ...patch }]);
      await expect(previewBankProduct(input)).rejects.toMatchObject({ code: 'invalid_data' });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const { input, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(body([info])).mockResolvedValueOnce(Response.json({ returnCode: 'TEMP_FAIL' }));
    await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('honors cancellation between calls and bounds the response body', async () => {
    const { input, fetcher } = fixture();
    const controller = new AbortController();
    fetcher.mockImplementationOnce(async () => {
      controller.abort();
      return body([info]);
    });
    await expect(previewBankProduct({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: 'unavailable' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(new Response(' '.repeat(524289)));
    await expect(previewBankProduct(input)).rejects.toMatchObject({ code: 'invalid_data' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('rejects mismatched row currencies and agency codes, including when the product matches', async () => {
    const { input } = fixture([info], [{ ...nav, currency: 'CNY' }]);
    await expect(previewBankProduct(input)).rejects.toMatchObject({ code: 'currency' });
    await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code: 'currency' });
    await expect(fetchMarketQuotes(fixture([info], [{ ...nav, zsaaCod: 'OTHER' }]).input))
      .rejects.toMatchObject({ code: 'invalid_symbol' });
    await expect(fetchMarketQuotes(fixture([info], [{ ...nav, zripNbr: 'FOO' }]).input))
      .rejects.toMatchObject({ code: 'invalid_symbol' });
  });

  it('accepts a confirmed internal fund identifier and equivalent currency labels on a unit NAV', async () => {
    const { input, fetcher } = fixture([{ ...info, funCod: 'FUND123', isSA: 1 }], [{
      zripInn: 'FUND123', zsaaCod: 'D07', znavDat: '20261230', currency: 'USD', znavVal: '', unitNetValue: '1.2',
    }]);
    expect(await previewBankProduct(input)).toMatchObject({
      salesCode: request.symbol, currency: 'USD', unitPrice: '1.2', date: '2026-12-30',
    });
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toMatchObject({ funCod: 'FUND123' });
    const ambiguous = fixture([{ ...info, funCod: 'FUND123' }], [
      { zripInn: 'FUND123', znavDat: '20261230', znavVal: '1.2' },
    ]);
    await expect(fetchMarketQuotes(ambiguous.input)).rejects.toMatchObject({ code: 'invalid_symbol' });
  });

  it('never reports a yield or cumulative NAV as a unit price', async () => {
    const { input } = fixture([info], [{ ...nav, znavVal: '', znavCtl: '1.3', rhtYld: '2.5' }]);
    expect((await previewBankProduct(input)).unitPrice).toBeUndefined();
    await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code: 'no_data' });
  });

  it('rejects missing credentials and unsafe codes before making any request', async () => {
    const { input, fetcher } = fixture();
    await expect(previewBankProduct({ ...input, cmbAuthSn: undefined })).rejects.toMatchObject({ code: 'invalid_key' });
    await expect(previewBankProduct({ ...input, cmbAuthSn: 'invalid' })).rejects.toMatchObject({ code: 'invalid_key' });
    await expect(previewBankProduct({ ...input, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(previewBankProduct({ ...input, request: { ...request, symbol: '../private' } }))
      .rejects.toMatchObject({ code: 'invalid_symbol' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
