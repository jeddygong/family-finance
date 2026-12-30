import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { createUsdRateLookup } from '../src/modules/holdings/usd-rate';
import { createSessionClient, setupAdminAndMember } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const route = '/api/holdings/usd-cny-rate';
const now = new Date('2026-05-11T08:00:00Z');
const xml = "<Cube><Cube time='2026-05-08'><Cube currency='USD' rate='1.0677'/>" +
  '<Cube currency="JPY" rate="150.25" /><Cube currency="CNY" rate="7.1355" /></Cube></Cube>';
const quote = { rate: '6.683057', date: '2026-05-08', source: 'ECB' };
let app: FastifyInstance | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  await app?.close();
  app = undefined;
});

it('only sends a fixed public request when a signed-in member of a CNY household asks for a rate', async () => {
  const request = vi.fn(async () => new Response(xml));
  vi.stubGlobal('fetch', request);
  app = await createTestApp({ now: () => now });
  const { admin, member } = await setupAdminAndMember(app, { currency: 'CNY' });
  expect((await createSessionClient(app).get(route)).statusCode).toBe(401);
  expect(request).not.toHaveBeenCalled();
  const response = await member.get(route + '?amount=999&symbol=Private');
  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.json()).toEqual(quote);
  expect((await admin.get(route)).json()).toEqual(quote);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
    credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
  });
});

it('leaves other ledger currencies offline', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  app = await createTestApp({ now: () => now });
  const { admin } = await setupAdminAndMember(app, { currency: 'USD' });
  expect((await admin.get(route)).statusCode).toBe(400);
  expect(request).not.toHaveBeenCalled();
});

it('computes ECB cross-rates for arbitrary pairs on /api/holdings/fx-rate and rejects same or unlisted currencies', async () => {
  const request = vi.fn(async () => new Response(xml));
  vi.stubGlobal('fetch', request);
  app = await createTestApp({ now: () => now });
  const { member } = await setupAdminAndMember(app, { currency: 'CNY' });

  const eurToCny = await member.get('/api/holdings/fx-rate?from=EUR');
  expect(eurToCny.statusCode).toBe(200);
  expect(eurToCny.headers['cache-control']).toBe('no-store');
  expect(eurToCny.json()).toEqual({ from: 'EUR', to: 'CNY', rate: '7.135500', date: '2026-05-08', source: 'ECB' });

  const jpyToCny = await member.get('/api/holdings/fx-rate?from=JPY');
  expect(jpyToCny.statusCode).toBe(200);
  expect(jpyToCny.json()).toEqual({ from: 'JPY', to: 'CNY', rate: '0.047491', date: '2026-05-08', source: 'ECB' });
  expect(request).toHaveBeenCalledTimes(1);

  expect((await member.get('/api/holdings/fx-rate?from=CNY')).statusCode).toBe(400);
  expect((await member.get('/api/holdings/fx-rate?from=INVALID')).statusCode).toBe(400);
  expect((await member.get('/api/holdings/fx-rate?from=TWD')).statusCode).toBe(503);
});

it('coalesces concurrent requests, expires saved quotes and backs off on failure', async () => {
  let clock = now;
  const request = vi.fn()
    .mockResolvedValueOnce(new Response(xml))
    .mockRejectedValueOnce(new Error('do not return upstream errors'))
    .mockResolvedValueOnce(new Response(xml.replace('2026-05-08', '2026-05-11')));
  vi.stubGlobal('fetch', request);
  app = await createTestApp({ now: () => clock });
  const { admin } = await setupAdminAndMember(app, { currency: 'CNY' });
  const lookup = createUsdRateLookup();
  expect(await Promise.all([lookup(now), lookup(now)])).toEqual([quote, quote]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(await lookup(new Date(now.getTime() + 14 * 60_000))).toEqual(quote);
  expect(await lookup(new Date(now.getTime() + 15 * 60_000))).toBeNull();
  expect(await lookup(new Date(now.getTime() + 15 * 60_000 + 59_000))).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  expect(await lookup(new Date(now.getTime() + 16 * 60_000))).toEqual({ ...quote, date: '2026-05-11' });
  request.mockRejectedValue(new Error('do not return upstream errors'));
  const response = await admin.get(route);
  expect(response.statusCode).toBe(503);
  expect(response.body).not.toContain('upstream');
  clock = new Date(now.getTime() + 30_000);
  expect((await admin.get(route)).statusCode).toBe(503);
  expect(request).toHaveBeenCalledTimes(4);
});

it('rejects stale, future, missing, zero, duplicate, ambiguous, oversized and failed responses', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  for (const invalid of [
    new Response(xml.replace('2026-05-08', '2026-05-02')),
    new Response(xml.replace('2026-05-08', '2026-05-12')),
    new Response(xml.replace('CNY', 'CAD')),
    new Response(xml.replace('1.0677', '0')),
    new Response(xml.replace('JPY', 'USD')),
    new Response(xml + xml),
    new Response(xml + ' '.repeat(65536)),
    new Response(xml, { status: 429 }),
  ]) {
    request.mockResolvedValueOnce(invalid);
    expect(await createUsdRateLookup()(now)).toBeNull();
  }
});
