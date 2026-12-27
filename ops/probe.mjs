// Run inside the candidate image with network disabled and only a scratch DB.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildServer } from './dist/index.js';

const app = await buildServer();
try {
  const load = path => readFileSync('drizzle/' + path, 'utf8');
  const expected = JSON.parse(load('meta/_journal.json')).entries.map(entry => ({
    hash: createHash('sha256').update(load(entry.tag + '.sql')).digest('hex'),
    created_at: entry.when,
  }));
  const applied = app.dbClient.sqlite.prepare(
    'SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at',
  ).all();
  assert.deepEqual(applied, expected);
  const get = url => app.inject({ method: 'GET', url });
  assert.equal((await get('/login')).statusCode, 200);
  assert.equal((await get('/api/health')).json().ok, true);
  const state = (await get('/api/bootstrap')).json();
  assert.equal(state.initialized, true);
  assert.equal(state.user, null);
  assert.equal(state.family, null);
  for (const url of ['/api/transactions/day', '/api/holdings', '/api/family']) {
    assert.equal((await get(url)).statusCode, 401);
  }
} finally {
  await app.close();
}
