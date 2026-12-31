#!/usr/bin/env bash
# Run from a clean source archive. Never use an existing project's .env or volumes.
set -euo pipefail
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES APP_IMAGE APP_ORIGIN \
  DATA_DIR_HOST BACKUP_DIR_HOST COOKIE_SECURE TRUST_PROXY
project="ff-test-$(python3 -c 'import secrets; print(secrets.token_hex(8))')"
compose() {
  docker compose --env-file /dev/null -p "$project" -f docker-compose.yml "$@"
}

compose config --quiet
compose --env-file .env.example config --quiet
APP_BIND_PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
export APP_BIND_PORT
compose config --format json | python3 -c '
import json, os, sys
config = json.load(sys.stdin)
assert set(config["services"]) == {"app"}
app = config["services"]["app"]
port = os.environ["APP_BIND_PORT"]
assert app["environment"]["APP_ORIGIN"] == "http://localhost:" + port
assert len(app["ports"]) == 1 and app["ports"][0]["host_ip"] == "127.0.0.1"
assert app["image"] == config["name"] + "-app:local"
assert {(v["type"], v["source"], v["target"]) for v in app["volumes"]} == {
    ("volume", "data", "/data"), ("volume", "backups", "/backups")}
for volume in ("data", "backups"):
    assert config["volumes"][volume]["name"] == config["name"] + "_" + volume
'
cleanup() {
  compose down --volumes --timeout 10
  if docker image inspect "$project-app:local" >/dev/null 2>&1; then
    docker image rm "$project-app:local"
  fi
}
trap cleanup EXIT

compose up -d --build --wait --wait-timeout 90
curl -fsS "http://127.0.0.1:$APP_BIND_PORT/setup" | grep -q '<div id="app"'
compose exec -T app node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
assert.notEqual(process.getuid(), 0);
const base = 'http://127.0.0.1:3000/api';
const headers = { origin: process.env.APP_ORIGIN, 'content-type': 'application/json' };
const post = (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
const bootstrap = await (await fetch(base + '/bootstrap')).json();
assert.equal(bootstrap.initialized, false);
const setup = await post('/setup', {
  familyName: '测试家庭', timezone: 'Asia/Shanghai', nickname: '测试',
  email: 'test@example.org', password: 'Aa1!' + randomUUID(),
});
assert.equal(setup.status, 201);
const cookie = setup.headers.get('set-cookie');
assert.match(cookie, /HttpOnly/i);
assert.doesNotMatch(cookie, /; Secure/i);
headers.cookie = cookie.split(';')[0];
const { user, today } = await setup.json();
const get = async path => (await fetch(base + path, { headers: { cookie: headers.cookie } })).json();
const market = await get('/market/settings');
assert.equal(market.chinaEnabled, false);
assert.equal(market.chinaWealthEnabled, false);
assert.equal(market.bankEnabled, false);
assert.equal(market.goldEnabled, false);
assert.equal(market.globalProvider, 'off');
assert.deepEqual(Object.keys(market.quotas).sort(), ['alpha', 'banks', 'chinawealth', 'custom', 'eastmoney', 'twelve', 'xaus', 'yahoo']);
const sync = await post('/market/sync', {});
assert.equal(sync.status, 200);
assert.deepEqual(await sync.json(), { items: [] });
const account = await post('/accounts', {
  name: 'Cash', type: 'cash', ownerUserId: user.id, openingAmount: '100', openedOn: today,
});
assert.equal(account.status, 201);
const accountId = (await get('/accounts/options')).items[0].id;
const categories = await get('/categories');
const categoryId = categories.items.find(c => c.type === 'expense').id;
const expense = await post('/transactions', { type: 'expense', categoryId, accountId, amount: '12.34', date: today });
assert.equal(expense.status, 201);
assert.equal((await expense.json()).transaction.amountCents, 1234);
assert.equal((await get('/accounts/wealth')).current.totalAssetsCents, 8766);
NODE

compose exec -T app node dist/scripts/backup.js
compose up -d --force-recreate --no-build --wait --wait-timeout 90
compose exec -T app node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import Database from 'better-sqlite3';
const files = readdirSync('/backups').filter(file => file.endsWith('.db'));
assert.equal(files.length, 1);
for (const path of [process.env.DATABASE_PATH, '/backups/' + files[0]]) {
  const db = new Database(path, { readonly: true });
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(db.prepare('SELECT amount_cents FROM transactions').pluck().all(), [1234]);
  db.close();
}
console.log('Compose setup, persistence and online backup verified');
NODE
