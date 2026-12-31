import { deflateSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { fetchMarketQuotes, previewBankProduct, type ProviderInput } from '../../src';
import { bankDetails } from '../../src/providers/banks';

const symbol = '23GS8689';
const reg = 'Z7000823001352';
const product = { prodId: symbol, prodName: 'Example USD', currency: 'USD', saleTarget: '7', enroFrid: 'GY' };
const row = { workDate: '2026-12-29', prodName: product.prodName, tableType: '4', value: '1.134800', totValue: '2.999900' };
const pdfPath = '//media.icbc.com.cn/apfs-default/finance/disclosure-report/fixture.pdf';

// In-memory PDF containing the bank's coordinate-based summary table.
// Includes a compressed content stream, a ToUnicode map and a stray delimiter.
function report(code = symbol, shares = ['23G8689B', symbol]) {
  const glyphs = new Set<string>();
  function label(x: number, y: number, text: string) {
    const hex = Buffer.from(text, 'utf16le').swap16().toString('hex');
    for (const glyph of hex.match(/.{4}/g)!) glyphs.add(glyph);
    return `1 0 0 1 ${x} ${y} Tm [<${hex}>] TJ`;
  }
  const fields = [
    ['产品登记编码', reg], ['产品名称', 'Example registered product'], ['产品代码', code],
    ['募集币种', '美元'], ['产品风险等级', '一级（PR1）'], ['产品投资性质', '固定收益类'],
  ];
  const text = [
    '} BT /F1 10 Tf',
    ...fields.map(([key, value], i) => label(130, 650 - i * 30, key!) + ' ' + label(350, 650 - i * 30, value!)),
    label(350, 300, '份额代码'), ...shares.map((share, i) => label(350, 275 - 25 * i, share)), 'ET',
  ].join('\n');
  const cmap = [...glyphs].map(glyph => `<${glyph}> <${glyph}>`).join('\n');
  return new Uint8Array(Buffer.concat([
    Buffer.from(`%PDF-1.7
1 0 obj << /Type /Page /Contents 2 0 R /Resources << /Font << /F1 3 0 R >> >> >> endobj
2 0 obj << /Filter /FlateDecode >> stream\n`), deflateSync(text), Buffer.from(`
endstream endobj
3 0 obj << /Encoding /Identity-H /ToUnicode 4 0 R >> endobj
4 0 obj << >> stream
beginbfchar
${cmap}
endbfchar
endstream endobj
%%EOF`),
  ]));
}

function fixture(options: {
  product?: object;
  reports?: string[];
  pdf?: Uint8Array<ArrayBuffer>;
  rows?: object[];
} = {}) {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    const ok = (data: unknown) => Response.json({ code: 0, data });
    if (path.endsWith('productList')) return ok({ list: [options.product ?? product] });
    if (path.endsWith('getRegisterOrgInfoList')) return ok([]);
    if (path.endsWith('getAllReports')) return ok({
      durationReport: (options.reports ?? [pdfPath]).map(disclosePdfUrl => ({ prodId: symbol, disclosePdfUrl })),
    });
    if (path.endsWith('getNetValueList')) return ok({ list: options.rows ?? [row] });
    if (init?.method === 'GET' && String(url) === 'https:' + pdfPath) return new Response(options.pdf ?? report());
    throw new Error('Unexpected ICBC URL');
  });
  const input: ProviderInput = {
    provider: 'banks', now: new Date('2026-12-30T12:00Z'), fetcher,
    request: { symbol, exchange: 'icbc', currency: 'USD', date: '2026-12-30' },
  };
  return { input, fetcher };
}

it('discovers ICBC metadata from a matching report without taking a default class or cumulative NAV', async () => {
  const { input, fetcher } = fixture();
  const preview = await previewBankProduct({ ...input, request: { ...input.request, currency: 'CNY' } });
  expect(preview).toMatchObject({
    bank: 'icbc', name: 'Example registered product', salesCode: symbol, currency: 'USD', prodRegCode: reg,
    issuer: '工银理财有限责任公司', risk: 'PR1', style: '固定收益类',
    subShareCodes: ['23G8689B', symbol], subShareCode: symbol, unitPrice: row.value, date: row.workDate,
  });
  for (const [url, init] of fetcher.mock.calls) {
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', signal: expect.any(AbortSignal) });
    expect(['https://papi.icbc.com.cn', 'https://media.icbc.com.cn']).toContain(new URL(String(url)).origin);
    if (init?.method === 'POST') {
      expect(String(init.body)).not.toContain(reg);
      expect(String(init.body)).not.toContain('currency');
    }
  }
});

it('requires an exact product hit and refuses mixed instruments or currencies', async () => {
  const different = fixture({ product: { ...product, prodId: symbol + 'B' } });
  await expect(previewBankProduct(different.input)).rejects.toMatchObject({ code: 'no_data' });
  expect(different.fetcher).toHaveBeenCalledTimes(1);
  await expect(fetchMarketQuotes(fixture({ rows: [{ ...row, prodName: 'different' }] }).input))
    .rejects.toMatchObject({ code: 'invalid_symbol' });
  await expect(fetchMarketQuotes(fixture({ rows: [{ ...row, currency: 'CNY' }] }).input))
    .rejects.toMatchObject({ code: 'currency' });
});

it('never infers a share from a sales code or trusts a PDF belonging to another product', async () => {
  const result = await previewBankProduct(fixture({ pdf: report(symbol, ['23G8689B']) }).input);
  expect(result.subShareCodes).toEqual(['23G8689B']);
  expect(result.subShareCode).toBeUndefined();
  const unrelated = await previewBankProduct(fixture({ pdf: report('ABC12345', ['OTHER123']) }).input);
  expect(unrelated.prodRegCode).toBeUndefined();
  expect(unrelated.subShareCodes).toEqual([]);
  expect(unrelated.unitPrice).toBe(row.value);
});

it('skips non-bank, credentialed and untrusted PDF URLs without making requests to those targets', async () => {
  const { input, fetcher } = fixture({ reports: [
    'https://media.icbc.com.cn.example.org/report.pdf', 'http://127.0.0.1/file', pdfPath.replace('//', 'https://user@'),
  ] });
  const result = await previewBankProduct(input);
  expect(result.prodRegCode).toBeUndefined();
  expect(fetcher.mock.calls.filter(([, init]) => init?.method !== 'POST')).toHaveLength(0);
});

it('bounds inflated PDF streams and keeps the independent NAV without attributing a registration', async () => {
  const bytes = Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj << /Type /Page /Contents 2 0 R >> endobj\n2 0 obj << /Filter /FlateDecode >> stream\n'),
    deflateSync('a'.repeat(1024 * 1024)),
    Buffer.from('\nendstream endobj\n%%EOF'),
  ]);
  const item = await previewBankProduct(fixture({ pdf: new Uint8Array(bytes) }).input);
  expect(item.prodRegCode).toBeUndefined();
  expect(item.subShareCodes).toEqual([]);
  expect(item.unitPrice).toBe(row.value);
});

it('requires evidence of the currency at lookup and rejects a conflicting quote currency at refresh', async () => {
  const unknown = fixture({ product: { ...product, prodName: 'Example', currency: undefined }, rows: [{ ...row, prodName: 'Example' }], reports: [] });
  await expect(previewBankProduct(unknown.input)).rejects.toMatchObject({ code: 'currency' });
  const { input } = fixture();
  await expect(fetchMarketQuotes({ ...input, request: { ...input.request, currency: 'CNY' } }))
    .rejects.toMatchObject({ code: 'currency' });
});

it('refreshes only the exact product and daily NAVs, preserving a missing disclosure and ignoring yield', async () => {
  const { input, fetcher } = fixture({ rows: [
    row, { ...row, workDate: '2026-12-28', value: null }, { ...row, workDate: '2026-12-25' },
  ] });
  const quotes = await fetchMarketQuotes(input);
  expect(quotes.map(q => [q.date, q.previousQuoteDate])).toEqual([['2026-12-25', undefined], ['2026-12-29', null]]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(['productList', 'getNetValueList']);
  await expect(fetchMarketQuotes(fixture({ rows: [{ ...row, tableType: '0' }] }).input))
    .rejects.toMatchObject({ code: 'no_data' });
});

it('aborts before I/O, propagates quota errors, and bounds declared and streamed bytes', async () => {
  const { input, fetcher } = fixture();
  await expect(fetchMarketQuotes({ ...input, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'unavailable' });
  expect(fetcher).not.toHaveBeenCalled();
  for (const [reply, code] of [
    [new Response('', { status: 429 }), 'quota'],
    [new Response('ok', { headers: { 'content-length': '9999999' } }), 'invalid_data'],
    [new Response('a'.repeat(524289)), 'invalid_data'],
  ] as const) {
    fetcher.mockResolvedValueOnce(reply);
    await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code });
  }
});

it('does not infer the denomination from an asset in the product name', async () => {
  const prodName = '美元债稳健型（本币份额）';
  const unsupported = fixture({
    product: { ...product, prodName, currency: undefined },
    rows: [{ ...row, prodName }], reports: [],
  });
  await expect(previewBankProduct(unsupported.input)).rejects.toMatchObject({ code: 'currency' });
  const verified = fixture({
    product: { ...product, prodName, currency: '人民币' },
    rows: [{ ...row, prodName }], reports: [],
  });
  expect(await previewBankProduct(verified.input)).toMatchObject({ name: prodName, currency: 'CNY' });
  expect(await fetchMarketQuotes(unsupported.input)).toMatchObject([{ currency: 'USD' }]);
});

it('uses the matched report when no structured currency is present and rejects conflicts', async () => {
  const unlabelled = fixture({ product: { ...product, prodName: 'Example', currency: undefined },
    rows: [{ ...row, prodName: 'Example' }] });
  expect(await previewBankProduct(unlabelled.input)).toMatchObject({ currency: 'USD', prodRegCode: reg });
  await expect(previewBankProduct(fixture({ product: { ...product, currency: 'CNY' } }).input))
    .rejects.toMatchObject({ code: 'currency' });
});

it('attempts the alternate NAV feed only after a valid empty page and requires product identity', async () => {
  const reply = (data: unknown) => Response.json({ code: 0, data });
  const malformed = fixture();
  malformed.fetcher.mockResolvedValueOnce(reply({ list: [product] })).mockResolvedValueOnce(reply({}));
  await expect(fetchMarketQuotes(malformed.input)).rejects.toMatchObject({ code: 'invalid_data' });
  expect(malformed.fetcher).toHaveBeenCalledTimes(2);
  const noName = { ...row, prodName: undefined };
  for (const prodId of [undefined, 'MISMATCH', symbol]) {
    const { input, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(reply({ list: [product] }))
      .mockResolvedValueOnce(reply({ list: [] }))
      .mockResolvedValueOnce(reply({ list: [{ ...noName, prodId }] }));
    if (prodId === symbol) {
      expect(await fetchMarketQuotes(input)).toMatchObject([{ symbol, unitPrice: row.value }]);
    } else {
      await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code: 'invalid_symbol' });
    }
    expect(fetcher.mock.calls[2]?.[0]).toMatch(/general\/getNetValue$/);
  }
});

it('does not download the same failed report twice or try more than three distinct PDFs', async () => {
  const { input, fetcher } = fixture({
    reports: [pdfPath, 'https:' + pdfPath, ...[1, 2, 3].map(i => pdfPath + '?report=' + i)],
    pdf: new Uint8Array(),
  });
  expect((await previewBankProduct(input)).unitPrice).toBe(row.value);
  const downloads = fetcher.mock.calls.filter(([, init]) => init?.method === 'GET');
  expect(downloads).toHaveLength(3);
  expect(new Set(downloads.map(([url]) => url)).size).toBe(3);
});

it('sorts CLI history across pages by disclosure date without treating income as a NAV', async () => {
  const { fetcher, input } = fixture();
  fetcher.mockImplementation(async (url, init) => {
    const ok = (data: unknown) => Response.json({ code: 0, data });
    if (String(url).endsWith('productList')) return ok({ list: [product] });
    if (!String(url).endsWith('getNetValueList')) return ok([]);
    const { pageIndex } = JSON.parse(String(init?.body));
    return ok({
      pages: 2,
      list: pageIndex === 1
        ? [{ ...row, workDate: '2026-12-28', tableType: '0' }]
        : [row, { ...row, workDate: '2026-12-31' }],
    });
  });
  const result = await bankDetails(input, true);
  expect(result.preview).toMatchObject({ date: row.workDate, unitPrice: row.value });
  expect(result.history).toMatchObject([
    { date: row.workDate, kind: 'nav', unitNav: row.value },
    { date: '2026-12-28', kind: 'cash_management', perMyriadIncome: row.value },
  ]);
});
