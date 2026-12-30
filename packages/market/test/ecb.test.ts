import { expect, it, vi } from 'vitest';
import { createFxRateLookup, createUsdRateLookup } from '../src';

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
