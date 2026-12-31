import { constants, createPublicKey, generateKeyPairSync, publicEncrypt } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { fetchMarketQuotes, previewChinaWealth, quoteIdentity, sampleQuoteRequest, type ProviderInput } from '../src';

const now = new Date('2026-12-30T05:00:00Z');
const request = sampleQuoteRequest('chinawealth', 'CNY', '2026-12-30');
const prodRegCode = 'Z7001626000529';
const subShareCode = '133064A';
const name = 'Example CNY wealth product';
const product = {
  prodBasicInfoVo: { prodRegCode, prodName: name, collCcy: 'CNY' },
  productTypeNetValueVo: {
    defaultSubShareCode: '133064AM',
    subShareList: [{ subShareCode: '133064AM', prodRegCode: null }, { subShareCode }],
    netValueVoList: { list: [{ subShareCode: '133064AM', shareNetVal: '1.0161' }] },
  },
};
const observation = {
  prodRegCode, subShareCode, prodName: name, currency: 'CNY', netValueDate: '2026-12-29',
  shareNetVal: '1.0162', acumltNetVal: '1.2', priceBuy: '1.19', yieldSevenDay: '2.23',
};

// Exercise the session with independent ephemeral test keys, no external service.
const testKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString();
function fixture(data: unknown) {
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/m/n')) {
      const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(String(init?.body), 'base64') });
      const wrapped = publicEncrypt({ key, padding: constants.RSA_PKCS1_PADDING },
        Buffer.from(Buffer.alloc(16, 4).toString('base64')));
      return new Response(wrapped.toString('base64'), { headers: { 'Set-Cookie': 'SESSION=first; Secure' } });
    }
    if (path.endsWith('/product/getInitData')) {
      return Response.json({ code: 200, data: testKey }, { headers: { 'Set-Cookie': 'SESSION=second; Secure' } });
    }
    return Response.json({ code: 200, data });
  });
  const input: ProviderInput = { request, now, provider: 'chinawealth', chinaWealthSignKey: 'test-only', fetcher };
  return { input, fetcher };
}

it('looks up the product by registration without selecting the default class', async () => {
  const { input, fetcher } = fixture(product);
  expect(await previewChinaWealth({ ...input, request: { ...request, exchange: '' } })).toEqual({
    ok: true, prodRegCode, name, subShareCodes: ['133064AM', '133064A'],
  });
  expect(String(fetcher.mock.calls[2]![0])).toMatch(/\/product\/getProductDetail$/);
  expect(new Headers(fetcher.mock.calls[1]![1]?.headers).get('Cookie')).toBe('SESSION=first');
  const final = new Headers(fetcher.mock.calls[2]![1]?.headers);
  expect(final.get('Cookie')).toBe('SESSION=second');
  expect(final.has('signature')).toBe(true);
  for (const [url, init] of fetcher.mock.calls) {
    expect(new URL(String(url)).origin).toEqual('https://xinxipilu.chinawealth.com.cn');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    expect(JSON.stringify(init)).not.toContain(input.chinaWealthSignKey);
  }
});

it('uses the selected class for the cache identity and only takes dated unit NAVs', async () => {
  expect(quoteIdentity('chinawealth', {
    type: 'bank_wealth', symbol: subShareCode, chinaWealthRegCode: prodRegCode, exchange: 'legacy',
  })).toEqual({ symbol: prodRegCode, exchange: subShareCode });
  const { input, fetcher } = fixture({ list: [
    observation, { ...observation, netValueDate: '2026-12-28' }, { ...observation, netValueDate: '2027-01-01' },
  ] });
  const quotes = await fetchMarketQuotes(input);
  expect(String(fetcher.mock.calls[2]![0])).toMatch(/\/product\/getNetValueList$/);
  expect(quotes.map(row => row.date)).toEqual(['2026-12-28', '2026-12-29']);
  expect(quotes.at(-1)).toEqual({
    provider: 'chinawealth', symbol: prodRegCode, exchange: subShareCode, date: observation.netValueDate,
    currency: 'CNY', kind: 'nav', unitPrice: '1.0162', fundName: name, previousQuoteDate: '2026-12-28',
  });
});

it('keeps a single bounded window of the selected share disclosures, with no extra requests', async () => {
  const list = Array.from({ length: 31 }, (_, i) => ({
    ...observation, netValueDate: new Date(Date.UTC(2026, 11, 30 - i)).toISOString().slice(0, 10),
  }));
  const { input, fetcher } = fixture({ list });
  const quotes = await fetchMarketQuotes(input);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(quotes).toHaveLength(30);
  expect(quotes[0]?.date).toBe('2026-12-01');
  expect(quotes[0]).not.toHaveProperty('previousQuoteDate');
  expect(quotes.at(-1)).toMatchObject({ date: '2026-12-30', previousQuoteDate: '2026-12-29' });
});

it('only links adjacent valid disclosures from this history, including irregular publication days', async () => {
  const { input } = fixture({ list: [
    observation, { ...observation, netValueDate: '2026-12-23' },
    { ...observation, netValueDate: '2026-12-24', shareNetVal: null },
    { ...observation, netValueDate: '2026-12-25' }, { ...observation, netValueDate: '2026-12-25' },
  ] });
  const quotes = await fetchMarketQuotes(input);
  expect(quotes.map(q => [q.date, q.previousQuoteDate])).toEqual([
    ['2026-12-23', undefined], ['2026-12-25', null], ['2026-12-29', '2026-12-25'],
  ]);
});

it('accepts USD details and unit NAVs only when the product and every share quote match the requested currency', async () => {
  const usd = { ...request, currency: 'USD' as const };
  const { input } = fixture({
    ...product, prodBasicInfoVo: { ...product.prodBasicInfoVo, collCcy: 'USD' },
  });
  await expect(previewChinaWealth({ ...input, request: usd })).resolves.toMatchObject({ ok: true, prodRegCode });
  await expect(previewChinaWealth(input)).rejects.toMatchObject({ code: 'currency' });
  await expect(previewChinaWealth({ ...fixture(product).input, request: usd })).rejects.toMatchObject({ code: 'currency' });

  const row = { ...observation, currency: 'USD' };
  const history = fixture({ list: [row] });
  await expect(fetchMarketQuotes({ ...history.input, request: usd })).resolves.toMatchObject([
    { currency: 'USD', unitPrice: observation.shareNetVal, kind: 'nav' },
  ]);
  const mixed = fixture({ list: [row, { ...observation, netValueDate: '2026-12-28' }] });
  await expect(fetchMarketQuotes({ ...mixed.input, request: usd })).rejects.toMatchObject({ code: 'currency' });
});

it.each([
  [{ subShareCode: '133064AM', shareNetVal: '1.0161' }, 'invalid_symbol'],
  [{ prodRegCode: 'Z7001626000530' }, 'invalid_symbol'],
  [{ currency: 'USD' }, 'currency'],
  [{ netValueDate: '2026-02-30' }, 'invalid_data'],
  [{ shareNetVal: null }, 'no_data'],
  [{ shareNetVal: '0' }, 'invalid_data'],
  [{ netValueDate: '2026-12-01' }, 'stale'],
] as const)('rejects incompatible NAVs %j', async (change, code) => {
  const { input } = fixture({ list: [{ ...observation, ...change }] });
  await expect(fetchMarketQuotes(input)).rejects.toMatchObject({ code });
});

it('does not query with an incomplete or invalid identity, a missing server key or an aborted request', async () => {
  const { input, fetcher } = fixture(null);
  await expect(previewChinaWealth({ ...input, chinaWealthSignKey: undefined })).rejects.toMatchObject({ code: 'unavailable' });
  await expect(fetchMarketQuotes({ ...input, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'unavailable' });
  for (const patch of [{ symbol: subShareCode }, { exchange: '' }, { currency: 'EUR' }] as const) {
    await expect(fetchMarketQuotes({ ...input, request: { ...request, ...patch } })).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
});

it('stops at an upstream verification challenge without following up or leaking its content', async () => {
  const { input, fetcher } = fixture(product);
  fetcher.mockResolvedValueOnce(Response.json({ code: 500, msg: '请先输入验证码', data: 'private' }));
  await expect(previewChinaWealth(input)).rejects.toMatchObject({ code: 'restricted', message: 'restricted' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('stops on a quota response and does not leak session material', async () => {
  const { input, fetcher } = fixture(product);
  fetcher.mockResolvedValueOnce(new Response('private upstream message', { status: 429 }));
  await expect(previewChinaWealth(input)).rejects.toMatchObject({ message: 'quota' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
