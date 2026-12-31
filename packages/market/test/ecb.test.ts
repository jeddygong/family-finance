import { expect, it, vi } from 'vitest';
import { createFxRateLookup, createUsdCnyHistoryLookup, createUsdRateLookup } from '../src';

const now = new Date('2026-05-11T08:00:00Z');
const xml = "<Cube><Cube time='2026-05-08'><Cube currency='USD' rate='1.0677'/>" +
  '<Cube currency="JPY" rate="150.25" /><Cube currency="CNY" rate="7.1355" /></Cube></Cube>';
const quote = { rate: '6.683057', date: '2026-05-08', source: 'ECB' };

it('shares a dated ECB table across pairs and skips requests for identical currencies', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(xml));
  const lookup = createFxRateLookup(request);
  expect(await lookup('USD', 'USD', now)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  expect(await Promise.all([lookup('USD', 'CNY', now), lookup('EUR', 'JPY', now)])).toEqual([
    { ...quote, from: 'USD', to: 'CNY' },
    { ...quote, from: 'EUR', to: 'JPY', rate: '150.250000' },
  ]);
  expect(await lookup('TWD', 'EUR', now)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('coalesces concurrent USD requests, expires saved quotes and backs off on failure', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(xml))
    .mockRejectedValueOnce(new Error('do not return upstream errors'))
    .mockResolvedValueOnce(new Response(xml.replace('2026-05-08', '2026-05-11')));
  const lookup = createUsdRateLookup(request);
  expect(await Promise.all([lookup(now), lookup(now)])).toEqual([quote, quote]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(await lookup(new Date(now.getTime() + 14 * 60_000))).toEqual(quote);
  expect(await lookup(new Date(now.getTime() + 15 * 60_000))).toBeNull();
  expect(await lookup(new Date(now.getTime() + 15 * 60_000 + 59_000))).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  expect(await lookup(new Date(now.getTime() + 16 * 60_000))).toEqual({ ...quote, date: '2026-05-11' });
});

it('rejects stale, future, missing, zero, duplicate, ambiguous, oversized and failed responses', async () => {
  for (const invalid of [
    new Response(xml.replace('2026-05-08', '2026-05-02')),
    new Response(xml.replace('2026-05-08', '2026-05-12')),
    new Response(xml.replace('CNY', 'CAD')),
    new Response(xml.replace('1.0677', '0')),
    new Response(xml.replace('JPY', 'USD')),
    new Response(xml + xml),
    new Response(xml + ' '.repeat(65536)),
    new Response(xml, { headers: { 'content-length': '65537' } }),
    new Response(xml, { status: 429 }),
  ]) {
    expect(await createUsdRateLookup(async () => invalid)(now)).toBeNull();
  }
});

const history = xml.replace('</Cube></Cube>', '</Cube>' +
  '<Cube time="2026-04-30"><Cube currency="USD" rate="1.1"/><Cube currency="CNY" rate="7.7"/></Cube>' +
  '<Cube time="2026-05-11"><Cube currency="USD" rate="1.2"/><Cube currency="CNY" rate="8.7"/></Cube></Cube>');

it('uses dated USD/CNY observations for a NAV batch, including weekends, without looking ahead', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(history));
  const lookup = createUsdCnyHistoryLookup(request);
  const [rate, concurrent] = await Promise.all([lookup(now), lookup(now)]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml', {
    redirect: 'error', credentials: 'omit', signal: expect.any(AbortSignal),
  });
  expect(rate('2026-05-11')).toBe('7.250000');
  expect(rate('2026-05-10')).toBe(quote.rate);
  expect(concurrent('2026-05-08')).toBe(quote.rate);
  expect(rate('2026-05-07')).toBe('7.000000'); // exactly seven days
  expect(rate('2026-04-29')).toBeUndefined();
  expect(rate('2026-05-12')).toBeUndefined();
  expect(rate('2026-04-31')).toBeUndefined();
  expect((await lookup(new Date(now.getTime() + 14 * 60_000)))('2026-05-10')).toBe(quote.rate);
  expect(request).toHaveBeenCalledTimes(1);
});

it('bounds the holiday fallback and backs off after failed historical requests without reusing expired data', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(xml.replace('2026-05-08', '2026-05-03')))
    .mockRejectedValueOnce(new Error('network failure'))
    .mockResolvedValueOnce(new Response(history));
  const lookup = createUsdCnyHistoryLookup(request);
  const rate = await lookup(now);
  expect(rate('2026-05-10')).toBe(quote.rate);
  expect(rate('2026-05-11')).toBeUndefined();
  expect((await lookup(new Date(now.getTime() + 15 * 60_000)))('2026-05-10')).toBeUndefined();
  expect((await lookup(new Date(now.getTime() + 15 * 60_000 + 59_000)))('2026-05-10')).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
  expect((await lookup(new Date(now.getTime() + 16 * 60_000)))('2026-05-11')).toBe('7.250000');
});

it('rejects invalid historical tables and never mixes currencies across days', async () => {
  const old = await createUsdCnyHistoryLookup(async () => new Response(xml.replace('2026-05-08', '2026-01-15')))(now);
  expect(old('2026-01-15')).toBeUndefined();
  for (const invalid of [
    new Response(history.replace('2026-05-11', '2026-05-12')),
    new Response(history.replace('2026-04-30', '2026-05-08')),
    new Response(history.replace('CNY', 'CAD')),
    new Response(history.replace('1.0677', '0')),
    new Response(history.replace('</Cube>', '')),
    new Response('<!DOCTYPE Cube>' + history),
    new Response(history + ' '.repeat(256 * 1024)),
    new Response(history, { headers: { 'content-length': '262145' } }),
    new Response(history, { status: 503 }),
  ]) {
    const rate = await createUsdCnyHistoryLookup(async () => invalid)(now);
    expect(rate('2026-05-08')).toBeUndefined();
  }
});

it('shares USD history across gold currencies and bank NAVs without substituting unsupported rates', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(history));
  const lookup = createUsdCnyHistoryLookup(request);
  const [cny, eur, unsupported] = await Promise.all([lookup(now), lookup(now, 'EUR'), lookup(now, 'TWD')]);
  expect(cny('2026-05-11')).toBe('7.250000');
  expect(eur('2026-05-11')).toBe('0.833333');
  expect(unsupported('2026-05-11')).toBeUndefined();
  expect(request).toHaveBeenCalledOnce();
});
