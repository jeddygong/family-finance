import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { setupLedger } from './helpers/api-client';
import { createTestApp } from './helpers/create-test-app';

const holdings = '/api/holdings';
const path = holdings + '/bank-mappings';
const link = { salesCode: 'GY040220', chinaWealthRegCode: 'Z7000826001598', symbol: '26G2085H' };

describe('bank sales codes', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app.close(); });

  async function setup() {
    app = await createTestApp({ now: () => new Date('2026-12-30T08:00:00Z') });
    const { admin, adminAccountId, member, institutions } = await setupLedger(app, {
      currency: 'CNY', institutionPreset: 'CN',
    });
    const institution = institutions[0]!;
    const draft = {
      ...link, id: randomUUID(), name: 'Test bank product', institutionId: institution.id, type: 'bank_wealth',
      initialAmount: '1000', firstBoughtOn: '2026-05-18', defaultAccountId: adminAccountId, funding: 'historical',
    };
    const lookup = async (institutionId = institution.id) => (await member.post(path + '/lookup', {
      institutionId, salesCode: ' gy040220 ',
    })).json().items;
    return { admin, member, draft, institution, lookup };
  }

  it('saves a local mapping with a holding, keeps different shares and scopes lookups to the distributor', async () => {
    const { admin, draft, lookup } = await setup();
    const first = await admin.post(holdings, { ...draft, salesCode: ' gy040220 ' });
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json().holding).toMatchObject(link);
    expect((await admin.post(holdings, draft)).statusCode).toBe(200);
    expect((await admin.post(holdings, { ...draft, salesCode: 'OTHER' })).statusCode).toBe(409);
    expect(await lookup()).toMatchObject([{ ...link, name: draft.name, institutionId: draft.institutionId }]);
    expect(await lookup('other')).toEqual([]);
    const other = { ...draft, id: randomUUID(), symbol: '26G2085F', name: 'Other share' };
    expect((await admin.post(holdings, other)).statusCode).toBe(201);
    expect(await lookup()).toMatchObject([{ symbol: other.symbol }, { symbol: draft.symbol }]);
    expect((await admin.delete(holdings + '/' + draft.id)).statusCode).toBe(200);
    expect(await lookup()).toHaveLength(2);
  });

  it('saves a sales code on a linked holding without sharing it, then lets the same codes be shared once', async () => {
    const { admin, draft, lookup } = await setup();
    const original = await admin.post(holdings, { ...draft, salesCode: '' });
    expect(original.statusCode).toBe(201);
    const url = holdings + '/' + draft.id;
    const saved = await admin.patch(url, {
      version: original.json().holding.version, salesCode: link.salesCode, rememberBankMapping: false,
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await admin.get(url)).json().holding).toMatchObject(link);
    expect(await lookup()).toEqual([]);

    const share = (version: number) => admin.patch(url, { version, rememberBankMapping: true });
    const shared = await share(saved.json().holding.version);
    expect(shared.statusCode).toBe(200);
    expect(await lookup()).toMatchObject([link]);
    expect((await share(shared.json().holding.version)).statusCode).toBe(200);
    expect(await lookup()).toHaveLength(1);
  });

  it('respects the sharing choice on creation and leaves existing mappings alone on later edits', async () => {
    const { admin, draft, lookup } = await setup();
    const first = await admin.post(holdings, { ...draft, rememberBankMapping: false });
    expect(first.statusCode).toBe(201);
    expect(first.json().holding).toMatchObject(link);
    expect(await lookup()).toEqual([]);
    const second = await admin.post(holdings, { ...draft, id: randomUUID(), rememberBankMapping: true });
    expect(second.statusCode).toBe(201);
    const mappings = await lookup();
    expect(mappings).toMatchObject([link]);
    const changed = await admin.patch(holdings + '/' + draft.id, {
      version: first.json().holding.version, ...link, symbol: '26G2085F', rememberBankMapping: false,
    });
    expect(changed.json().holding).toMatchObject({ ...link, symbol: '26G2085F' });
    expect(await lookup()).toEqual(mappings);
  });

  it('respects manual and legacy codes, records an explicit edit and preserves partial updates', async () => {
    const { admin, draft, lookup } = await setup();
    const invalid = { ...draft, salesCode: 'bad code' };
    expect((await admin.post(holdings, invalid)).statusCode).toBe(400);
    expect((await admin.post(holdings, { ...draft, type: 'fund', chinaWealthRegCode: '' })).statusCode).toBe(400);
    const manual = await admin.post(holdings, { ...draft, symbol: 'GY040220', chinaWealthRegCode: '', salesCode: '' });
    expect(manual.statusCode).toBe(201);
    expect(await lookup()).toEqual([]);
    const url = holdings + '/' + draft.id;
    const updated = await admin.patch(url, { version: manual.json().holding.version, ...link });
    expect(updated.json().holding).toMatchObject(link);
    expect(await lookup()).toMatchObject([link]);
    const edited = await admin.patch(url, { version: updated.json().holding.version, note: 'New note' });
    expect(edited.json().holding).toMatchObject(link);
    const cleared = await admin.patch(url, { version: edited.json().holding.version, symbol: 'ABC' });
    expect(cleared.json().holding).toMatchObject({ salesCode: '', chinaWealthRegCode: '' });
    expect(await lookup()).toHaveLength(1);
  });

  it('limits bulk management to admins, validates the whole file and never rewrites live holdings', async () => {
    const { admin, member, draft, lookup, institution } = await setup();
    const row = { ...link, institutionName: institution.name, name: draft.name };
    const file = { format: 'family-finance.bank-mappings.v1', items: [row] };
    const upload = path + '/import';
    expect((await member.get(path)).statusCode).toBe(403);
    expect((await member.post(upload, file)).statusCode).toBe(403);
    for (const bad of [{ institutionName: 'Missing institution' }, { salesCode: ' ' }, { symbol: '<input>' },
      { chinaWealthRegCode: 'Z' }, { ownerUserId: 'u' }]) {
      expect((await admin.post(upload, { ...file, items: [row, { ...row, ...bad }] })).statusCode).toBe(400);
    }
    expect(await lookup()).toEqual([]);
    expect((await admin.post(upload, file)).json()).toEqual({ added: 1, skipped: 0 });
    expect((await admin.post(upload, file)).json()).toEqual({ added: 0, skipped: 1 });
    expect((await admin.post(holdings, draft)).statusCode).toBe(201);
    const { items } = (await admin.get(path)).json();
    expect(items).toMatchObject([row]);
    expect((await member.delete(path + '/' + items[0].id)).statusCode).toBe(403);
    expect((await admin.delete(path + '/' + items[0].id)).statusCode).toBe(200);
    expect(await lookup()).toEqual([]);
    const url = holdings + '/' + draft.id;
    const { holding } = (await admin.get(url)).json();
    expect(holding).toMatchObject(link);
    expect((await admin.patch(url, { version: holding.version, note: 'Legacy edit' })).statusCode).toBe(200);
    expect(await lookup()).toEqual([]);
  });
});
