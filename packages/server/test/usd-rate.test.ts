import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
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
  expect((await admin.get('/api/holdings/fx-rate?from=USD')).json()).toEqual({
    ...quote, from: 'USD', to: 'CNY',
  });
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

it('hides upstream errors and backs off across legacy and multi-currency routes', async () => {
  let clock = now;
  const request = vi.fn().mockRejectedValue(new Error('do not return upstream errors'));
  vi.stubGlobal('fetch', request);
  app = await createTestApp({ now: () => clock });
  const { admin } = await setupAdminAndMember(app, { currency: 'CNY' });
  const response = await admin.get(route);
  expect(response.statusCode).toBe(503);
  expect(response.body).not.toContain('upstream');
  clock = new Date(now.getTime() + 30_000);
  expect((await admin.get('/api/holdings/fx-rate?from=EUR')).statusCode).toBe(503);
  expect(request).toHaveBeenCalledTimes(1);
});
