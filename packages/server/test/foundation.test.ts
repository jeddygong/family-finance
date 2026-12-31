import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z as zod } from 'zod';
import { eq } from 'drizzle-orm';
import { parseEnv } from '../src/config/env';
import { createDatabase, resolveMigrationsFolder } from '../src/db/client';
import {
  accounts,
  accountMovements,
  categories,
  families,
  holdingEvents,
  holdings,
  institutions,
  marketCache,
  marketRequests,
  marketSettings,
  marketStatus,
  sessions,
  transactions,
  userPreferences,
  users,
} from '../src/db/schema';
import { ConflictError } from '../src/http/errors';
import { parseOrThrow } from '../src/http/parse';
import { runOnlineBackup } from '../src/scripts/backup';
import { requireAdminPreHandler, requireAuthPreHandler } from '../src/security/auth-hook';
import { hashPassword, verifyPassword } from '../src/security/password';
import { createTokenPair, hashToken } from '../src/security/token';
import { createTestApp, TEST_ORIGIN } from './helpers/create-test-app';
import { setupAdminAndMember } from './helpers/api-client';

const EXPECTED_TABLES = [
  'account_movements',
  'accounts',
  'action_tokens',
  'bank_mappings',
  'categories',
  'families',
  'holding_events',
  'holdings',
  'institutions',
  'login_attempts',
  'market_cache',
  'market_requests',
  'market_settings',
  'market_status',
  'sessions',
  'transactions',
  'user_preferences',
  'users',
];

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('env config', () => {
  it('applies secure defaults and parses booleans without coercion bugs', () => {
    const devEnv = parseEnv({
      NODE_ENV: 'development',
      COOKIE_SECURE: 'false',
      TRUST_PROXY: '0',
      APP_ORIGIN: 'http://localhost:5173/some/path',
    });
    expect(devEnv.COOKIE_SECURE).toBe(false);
    expect(devEnv.TRUST_PROXY).toBe(false);
    expect(devEnv.APP_ORIGIN).toBe('http://localhost:5173');
    expect(devEnv.LOG_LEVEL).toBe('info');

    const prodEnv = parseEnv({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://home.example.com/',
      TRUST_PROXY: 'true',
    });
    expect(prodEnv.COOKIE_SECURE).toBe(true);
    expect(prodEnv.TRUST_PROXY).toBe(true);
    expect(prodEnv.APP_ORIGIN).toBe('https://home.example.com');
  });

  it('rejects invalid APP_ORIGIN and boolean values', () => {
    expect(() => parseEnv({ APP_ORIGIN: 'not-a-url' })).toThrow();
    expect(() => parseEnv({ COOKIE_SECURE: 'maybe' })).toThrow();
  });
});

describe('database layer & schema constraints', () => {
  it('restores linked transactions and both sides of a transfer from an online SQLite backup', async () => {
    const databasePath = path.join(makeTempDir('family-finance-backup-'), 'ledger.db');
    const app = await createTestApp({ env: { DATABASE_PATH: databasePath } });
    try {
      const { admin, adminUser, today, categories } = await setupAdminAndMember(app);
      for (const name of ['A', 'B']) {
        const response = await admin.post('/api/accounts', {
          name, type: 'bank', openingAmount: '100', openedOn: today, ownerUserId: adminUser.id,
        });
        expect(response.statusCode).toBe(201);
      }
      const [from, to] = (await admin.get('/api/accounts')).json().items;
      expect((await admin.post('/api/accounts/transfers', {
        fromAccountId: from.id, toAccountId: to.id, fromVersion: 1, toVersion: 1,
        amount: '10', occurredOn: today,
      })).statusCode).toBe(201);
      expect((await admin.post('/api/transactions', {
        accountId: to.id, type: 'expense', amount: '12.35',
        categoryId: categories.find(c => c.type === 'expense')!.id,
      })).statusCode).toBe(201);

      const backup = runOnlineBackup({ databasePath });
      expect(backup.integrityOk).toBe(true);
      const restored = createDatabase({ databasePath: backup.backupPath });
      try {
        expect(restored.sqlite.pragma('foreign_key_check')).toEqual([]);
        expect(restored.db.select().from(transactions).get()).toMatchObject({ accountId: to.id, amountCents: 1235 });
        expect(restored.db.select().from(accounts).all()).toHaveLength(2);
        expect(restored.db.select().from(accountMovements).get()).toMatchObject({
          fromAccountId: from.id, toAccountId: to.id, amountCents: 1000,
        });
      } finally {
        restored.close();
      }
    } finally {
      await app.close();
    }
  });

  const releases = [
    '1.0', '1.1', '1.2', '1.3', '1.4', '1.5.0', '1.5.1', '1.5.2-bank-preview', '1.5.2-gold-preview', '1.5.4', '1.5.5', '1.6.0',
    '1.7.0', '1.7.1', '1.7.2', '1.7.2-bank-preview',
  ];
  it.each(releases)('upgrades a v%s file without losing financial records or user preferences', (version) => {
    const migration = releases.indexOf(version);
    const dir = makeTempDir('family-finance-upgrade-');
    const databasePath = path.join(dir, 'ledger.db');
    const migrations = resolveMigrationsFolder();
    const journal = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/_journal.json'), 'utf8'));
    // Include the bank wealth and gold previews as well as the published migrations.
    const entries = journal.entries.slice(0, migration + 1);
    fs.mkdirSync(path.join(dir, 'meta'));
    fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const { tag } of entries) {
      fs.copyFileSync(path.join(migrations, `${tag}.sql`), path.join(dir, `${tag}.sql`));
    }
    const legacy = createDatabase({ databasePath, migrationsFolder: dir });
    // Use original columns for all versions and populate newer columns when present.
    const records = (client: typeof legacy) => ({
      holdings: client.sqlite.prepare<[], { id: string }>('SELECT * FROM holdings ORDER BY id').all(),
      events: client.sqlite.prepare<[], object>('SELECT * FROM holding_events ORDER BY id').all(),
      market: migration >= 3 ? {
        settings: client.sqlite.prepare<[], object>('SELECT * FROM market_settings').get(),
        statuses: client.db.select().from(marketStatus).orderBy(marketStatus.holdingId).all(),
        cache: client.db.select().from(marketCache).orderBy(marketCache.instrument).all(),
        requests: client.db.select().from(marketRequests).orderBy(marketRequests.id).all(),
      } : null,
      transactions: client.sqlite.prepare<[], object>('SELECT * FROM transactions ORDER BY id').all(),
    });
    let before: ReturnType<typeof records>;
    try {
      legacy.sqlite.exec(`
        INSERT INTO families (id,singleton_key,name,timezone,created_at,updated_at)
          VALUES ('f', 1, 'Family', 'Asia/Shanghai', '2026-01-01', '2026-01-01');
        INSERT INTO users VALUES ('u', 'f', 'test@example.org', 'hash', 'Admin', 'admin', 'active', '2026-01-01', NULL);
        INSERT INTO categories VALUES ('c', 'f', 'expense', 'Food', 1, 0, 1);
        INSERT INTO institutions VALUES ('i', 'f', 'Bank', 0, 1);
        INSERT INTO user_preferences (user_id,last_expense_category_id,last_income_category_id,last_institution_id)
          VALUES ('u', 'c', NULL, 'i');
        INSERT INTO transactions (id,family_id,type,amount_cents,category_id,occurred_on,occurred_at,note,created_by,updated_by,version,deleted_at,created_at,updated_at) VALUES
          ('t', 'f', 'expense', 678, 'c', '2026-01-01', '2026-01-01T12:00:00', '', 'u', 'u', 1, NULL, '2026-01-01', '2026-01-01');
        INSERT INTO holdings (id,family_id,name,institution_id,type,owner_user_id,first_bought_on,maturity_on,note,created_by,updated_by,version,deleted_at,created_at,updated_at) VALUES
          ('a', 'f', 'Fund', 'i', 'fund', 'u', '2026-01-01', NULL, 'note', 'u', 'u', 2, NULL, '2026-01-01', '2026-01-05'),
          ('b', 'f', 'Cash', 'i', 'demand', 'u', '2026-01-01', NULL, '', 'u', 'u', 1, '2026-01-06', '2026-01-01', '2026-01-06');
        INSERT INTO holding_events (id,holding_id,type,amount_cents,occurred_on,seq,created_by,version,deleted_at,created_at,updated_at) VALUES
          ('ea', 'a', 'buy_initial', 12345, '2026-01-01', 1, 'u', 1, NULL, '2026-01-01', '2026-01-01'),
          ('ev', 'a', 'valuation', 12500, '2026-01-02', 2, 'u', 3, '2026-01-05', '2026-01-02', '2026-01-05'),
          ('eb', 'b', 'buy_initial', 789, '2026-01-01', 1, 'u', 1, NULL, '2026-01-01', '2026-01-01');
      `);
      if (migration >= 1) {
        legacy.sqlite.exec(`
          UPDATE families SET currency = 'USD';
          UPDATE user_preferences SET gain_color = 'green-up';
          UPDATE holdings SET type = 'etf' WHERE id = 'a';
        `);
      }
      if (migration >= 2) {
        legacy.sqlite.exec(`
          UPDATE holdings SET symbol='IBM', exchange='NYSE' WHERE id='a';
          UPDATE holding_events SET quantity='1.00000001' WHERE id='ea';
          UPDATE holding_events SET unit_price='125' WHERE id='ev';
        `);
      }
      if (migration >= 3) {
        legacy.sqlite.exec(`
          UPDATE holding_events SET provider='yahoo' WHERE id='ev';
          INSERT INTO market_settings (family_id,version,china_enabled,global_provider,auto_sync,credentials,last_sync_at)
            VALUES ('f', 4, 0, 'yahoo', 1, '{}', '2026-01-02');
          INSERT INTO market_status VALUES ('a', '["yahoo","IBM","NYSE","USD"]', '2026-01-02', '2026-01-02', '2026-01-02', NULL);
          INSERT INTO market_requests (provider, requested_at) VALUES ('yahoo', 1767387600000);
          INSERT INTO market_cache VALUES ('["yahoo","IBM","NYSE","USD"]', 1767387600000,
            '[{"symbol":"IBM","exchange":"NYSE","currency":"USD","date":"2026-01-02","unitPrice":"125","kind":"close","provider":"yahoo"}]');
        `);
      }
      if (migration >= 4) {
        legacy.sqlite.exec(`
          INSERT INTO accounts VALUES ('bank','f','Bank','bank','u',50000,'2026-01-01',NULL,3);
          UPDATE transactions SET account_id='bank' WHERE id='t';
          INSERT INTO account_movements VALUES ('adj','f','adjustment',NULL,'bank',200,'2026-01-03','','u','2026-01-03');
        `);
      }
      if (migration >= 5) {
        legacy.sqlite.exec(`
          UPDATE holding_events SET account_id='bank', fee_cents=25 WHERE id='ea';
          UPDATE holdings SET deleted_at=NULL WHERE id='b';
          INSERT INTO holding_events (id,holding_id,type,amount_cents,occurred_on,seq,created_by,version,created_at,updated_at,account_id)
            VALUES ('extra','b','buy_more',100,'2026-01-02',2,'u',1,'2026-01-02','2026-01-02','bank');
        `);
      }
      if (migration >= 6) {
        // A paid purchase with its default cleared and a manually linked holding
        // must keep their distinct settings, including the original type and code.
        legacy.sqlite.exec(`
          UPDATE holdings SET type='money_market', symbol='133064A', exchange='Legacy-X', default_account_id='bank' WHERE id='b';
          INSERT INTO holding_events (id,holding_id,type,amount_cents,occurred_on,seq,created_by,version,created_at,updated_at,reinvest)
            VALUES ('reinvest','b','dividend',35,'2026-01-03',3,'u',1,'2026-01-03','2026-01-03',1);
          INSERT INTO market_status VALUES ('b', 'Legacy-X:133064A', '2026-01-04', NULL, NULL, 'invalid_symbol');
        `);
      }
      if (migration >= 7) {
        legacy.sqlite.exec("UPDATE holdings SET type='bank_wealth' WHERE id='b'");
      }
      if (migration === 7) {
        expect(() => legacy.sqlite.exec("UPDATE holdings SET type='gold' WHERE id='a'")).toThrow();
      }
      if (migration >= 8) {
        legacy.sqlite.exec("UPDATE holdings SET type='gold' WHERE id='a'");
      }
      if (migration === 8) {
        expect(() => legacy.sqlite.exec("UPDATE holdings SET type='usd_wealth' WHERE id='a'")).toThrow();
      }
      if (migration >= 9) {
        legacy.sqlite.exec("UPDATE holdings SET type='usd_wealth' WHERE id='a'");
      }
      if (migration >= 10) {
        // v1.5.5 may already hold instruments denominated outside the household currency.
        legacy.sqlite.exec("UPDATE holdings SET currency=CASE WHEN id='a' THEN 'USD' ELSE 'EUR' END");
      }
      if (migration >= 11) {
        legacy.sqlite.exec("UPDATE holdings SET type='bank_wealth',currency='CNY',china_wealth_reg_code='Z7001626000529',symbol='133064A' WHERE id='b'");
        legacy.sqlite.exec('UPDATE market_settings SET china_wealth_enabled=1');
      }
      if (migration >= 12) {
        legacy.sqlite.exec(`
          UPDATE holdings SET sales_code='BANK-123' WHERE id='b';
          INSERT INTO bank_mappings (id, family_id, institution_id, sales_code, china_wealth_reg_code, symbol, name)
            VALUES ('link', 'f', 'i', 'BANK-123', 'Z7001626000529', '133064A', 'Saved product');
        `);
      }
      if (migration >= 13) legacy.sqlite.exec('UPDATE market_settings SET gold_enabled=1');
      if (migration >= 14) legacy.sqlite.exec("UPDATE holding_events SET previous_quote_date='2026-01-01' WHERE id='ev'");
      if (migration >= 15) legacy.sqlite.exec("UPDATE holdings SET bank_provider='cmb',sales_code='133064A',china_wealth_reg_code='',symbol='' WHERE id='b'");
      before = records(legacy);
    } finally {
      legacy.close();
    }

    const upgraded = createDatabase({ databasePath });
    try {
      expect(records(upgraded)).toEqual({
        holdings: before.holdings.map((row) => ({
          currency: migration >= 1 ? 'USD' : 'CNY',
          china_wealth_reg_code: '', sales_code: '', bank_provider: null, bank_product: null,
          symbol: '', exchange: '', default_account_id: migration >= 5 && row.id === 'a' ? 'bank' : null, ...row,
        })),
        events: before.events.map((row) => ({
          quantity: null, unit_price: null, provider: null, previous_quote_date: null, account_id: null, fee_cents: 0, reinvest: 0,
          usd_amount_cents: null, usd_fee_cents: null, usd_cny_rate: null, ...row,
        })),
        market: before.market && {
          ...before.market, settings: { china_wealth_enabled: 0, gold_enabled: 0, bank_enabled: 0, ...before.market.settings },
        },
        transactions: before.transactions.map((row) => ({ account_id: null, ...row })),
      });
      expect(upgraded.sqlite.prepare('SELECT * FROM bank_mappings').all()).toEqual(migration >= 12 ? [{
        id: 'link', family_id: 'f', institution_id: 'i', sales_code: 'BANK-123',
        china_wealth_reg_code: 'Z7001626000529', symbol: '133064A', name: 'Saved product',
      }] : []);
      expect(upgraded.db.select().from(accounts).all()).toMatchObject(
        migration >= 4 ? [{ id: 'bank', version: 3, openingCents: 50000 }] : [],
      );
      expect(upgraded.db.select().from(accountMovements).all()).toMatchObject(
        migration >= 4 ? [{ id: 'adj', toAccountId: 'bank', amountCents: 200 }] : [],
      );
      if (migration >= 3) {
        expect(upgraded.db.select().from(marketSettings).get()).toMatchObject({
          globalProvider: 'yahoo', autoSync: true, version: 4, chinaWealthEnabled: migration >= 11,
          goldEnabled: migration >= 13, bankEnabled: false,
        });
      }
      expect(upgraded.db.select().from(families).get()?.currency).toBe(migration >= 1 ? 'USD' : 'CNY');
      expect(upgraded.db.select().from(userPreferences).get()).toMatchObject({
        gainColor: migration >= 1 ? 'green-up' : 'red-up',
        lastExpenseCategoryId: 'c',
        lastInstitutionId: 'i',
      });
      expect(upgraded.sqlite.pragma('foreign_key_check')).toEqual([]);
      expect(upgraded.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(() => upgraded.sqlite.exec("UPDATE holdings SET type='invalid'")).toThrow();
      upgraded.sqlite.exec("UPDATE holdings SET type='bank_wealth' WHERE id='b'");
      upgraded.sqlite.exec("UPDATE holdings SET type='gold' WHERE id='a'");
      expect(upgraded.db.select().from(holdings).where(eq(holdings.id, 'a')).get()?.type).toBe('gold');
      upgraded.sqlite.exec("UPDATE holdings SET type='usd_wealth' WHERE id='a'");
      expect(upgraded.db.select().from(holdings).where(eq(holdings.id, 'a')).get()?.type).toBe('usd_wealth');
      const indexes = upgraded.sqlite.prepare("SELECT name FROM pragma_index_list('holdings')").pluck().all();
      expect(indexes).toEqual(expect.arrayContaining(['holdings_family_institution_idx', 'holdings_default_account_id_idx']));
      const eventIndexes = upgraded.sqlite.prepare("SELECT name FROM pragma_index_list('holding_events')").pluck().all();
      expect(eventIndexes).toEqual(expect.arrayContaining(['holding_events_holding_date_seq_idx', 'holding_events_account_id_idx']));
      expect(() => upgraded.sqlite.exec("UPDATE holding_events SET type='invalid'")).toThrow();
      upgraded.sqlite.exec("UPDATE holding_events SET type='dividend' WHERE id='ev'");
    } finally {
      upgraded.close();
    }
  });

  it('backfills holding currency to USD for usd_wealth and family currency for others on upgrade', () => {
    const dir = makeTempDir('family-finance-currency-upgrade-');
    const databasePath = path.join(dir, 'ledger.db');
    const migrations = resolveMigrationsFolder();
    const journal = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/_journal.json'), 'utf8'));
    const entries = journal.entries.slice(0, 10);
    fs.mkdirSync(path.join(dir, 'meta'));
    fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const { tag } of entries) {
      fs.copyFileSync(path.join(migrations, `${tag}.sql`), path.join(dir, `${tag}.sql`));
    }
    const legacy = createDatabase({ databasePath, migrationsFolder: dir });
    try {
      legacy.sqlite.exec(`
        INSERT INTO families (id,singleton_key,name,timezone,currency,created_at,updated_at)
          VALUES ('f', 1, 'Family', 'Asia/Shanghai', 'CNY', '2026-01-01', '2026-01-01');
        INSERT INTO users VALUES ('u', 'f', 'test@example.org', 'hash', 'Admin', 'admin', 'active', '2026-01-01', NULL);
        INSERT INTO institutions VALUES ('i', 'f', 'Bank', 0, 1);
        INSERT INTO holdings (id,family_id,name,institution_id,type,owner_user_id,first_bought_on,maturity_on,note,created_by,updated_by,version,deleted_at,created_at,updated_at) VALUES
          ('u1', 'f', 'USD Plan', 'i', 'usd_wealth', 'u', '2026-01-01', NULL, '', 'u', 'u', 1, NULL, '2026-01-01', '2026-01-01'),
          ('c1', 'f', 'CNY Fund', 'i', 'fund', 'u', '2026-01-01', NULL, '', 'u', 'u', 1, NULL, '2026-01-01', '2026-01-01');
      `);
    } finally {
      legacy.close();
    }
    const upgraded = createDatabase({ databasePath });
    try {
      expect(upgraded.db.select({ id: holdings.id, currency: holdings.currency }).from(holdings).all())
        .toEqual([
          { id: 'u1', currency: 'USD' },
          { id: 'c1', currency: 'CNY' },
        ]);
    } finally {
      upgraded.close();
    }
  });

  it('migrates all tables on :memory: and enforces WAL/PRAGMAs on file database', () => {
    const memoryClient = createDatabase({ databasePath: ':memory:' });
    try {
      const rows = memoryClient.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name",
        )
        .all() as Array<{ name: string }>;
      expect(rows.map((row) => row.name)).toEqual(EXPECTED_TABLES);
      expect(memoryClient.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(memoryClient.sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
    } finally {
      memoryClient.close();
    }

    const dir = makeTempDir('family-finance-db-');
    const dbFile = path.join(dir, 'nested', 'family-finance.db');
    const fileClient = createDatabase({ databasePath: dbFile });
    try {
      expect(fs.existsSync(dbFile)).toBe(true);
      expect(String(fileClient.sqlite.pragma('journal_mode', { simple: true })).toLowerCase()).toBe(
        'wal',
      );
      expect(fileClient.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
      expect(fileClient.sqlite.pragma('synchronous', { simple: true })).toBe(1);
    } finally {
      fileClient.close();
    }

    const reopened = createDatabase({ databasePath: dbFile });
    try {
      const rows = reopened.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name",
        )
        .all() as Array<{ name: string }>;
      expect(rows.map((row) => row.name)).toEqual(EXPECTED_TABLES);
    } finally {
      reopened.close();
    }
  });

  it('enforces single-family lock, checks, cascades, set-null FKs, and atomic rollback', () => {
    const client = createDatabase({ databasePath: ':memory:' });
    const now = '2026-12-24T10:00:00.000Z';

    try {
      client.db
        .insert(families)
        .values({
          id: 'fam-1',
          name: '我们的家',
          timezone: 'Asia/Shanghai',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      expect(() =>
        client.db
          .insert(families)
          .values({
            id: 'fam-2',
            singletonKey: 1,
            name: '第二个家',
            timezone: 'Asia/Shanghai',
            createdAt: now,
            updatedAt: now,
          })
          .run(),
      ).toThrow();

      expect(() =>
        client.db
          .insert(families)
          .values({
            id: 'fam-3',
            singletonKey: 2,
            name: '越权家',
            timezone: 'Asia/Shanghai',
            createdAt: now,
            updatedAt: now,
          })
          .run(),
      ).toThrow();

      client.db
        .insert(users)
        .values({
          id: 'user-1',
          familyId: 'fam-1',
          email: 'admin@example.com',
          passwordHash: 'hash',
          nickname: '爸爸',
          role: 'admin',
          status: 'active',
          createdAt: now,
        })
        .run();

      client.db
        .insert(categories)
        .values({
          id: 'cat-1',
          familyId: 'fam-1',
          type: 'expense',
          name: '餐饮',
          isPreset: true,
          disabled: false,
          sort: 1,
        })
        .run();

      client.db
        .insert(institutions)
        .values({
          id: 'inst-1',
          familyId: 'fam-1',
          name: '支付宝',
          isPreset: true,
          sort: 1,
        })
        .run();

      client.db
        .insert(userPreferences)
        .values({
          userId: 'user-1',
          lastExpenseCategoryId: 'cat-1',
          lastInstitutionId: 'inst-1',
        })
        .run();

      expect(() =>
        client.db
          .insert(transactions)
          .values({
            id: 'tx-bad',
            familyId: 'fam-1',
            type: 'expense',
            amountCents: 0,
            categoryId: 'cat-1',
            occurredOn: '2026-12-24',
            occurredAt: '2026-12-24T12:00:00',
            note: '',
            createdBy: 'user-1',
            updatedBy: 'user-1',
            createdAt: now,
            updatedAt: now,
          })
          .run(),
      ).toThrow();

      client.db
        .insert(holdings)
        .values({
          id: 'hold-1',
          familyId: 'fam-1',
          name: '余额宝',
          institutionId: 'inst-1',
          type: 'demand',
          ownerUserId: 'user-1',
          firstBoughtOn: '2026-12-01',
          maturityOn: null,
          note: '',
          createdBy: 'user-1',
          updatedBy: 'user-1',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      client.db
        .insert(holdingEvents)
        .values({
          id: 'evt-1',
          holdingId: 'hold-1',
          type: 'valuation',
          amountCents: 0,
          occurredOn: '2026-12-24',
          seq: 1,
          createdBy: 'user-1',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      client.db.delete(holdings).where(eq(holdings.id, 'hold-1')).run();
      const remainingEvents = client.db.select().from(holdingEvents).all();
      expect(remainingEvents).toHaveLength(0);

      client.db.delete(categories).where(eq(categories.id, 'cat-1')).run();
      const pref = client.db
        .select()
        .from(userPreferences)
        .where(eq(userPreferences.userId, 'user-1'))
        .get();
      expect(pref?.lastExpenseCategoryId).toBeNull();
      expect(pref?.lastInstitutionId).toBe('inst-1');

      expect(() =>
        client.transactionImmediate((tx) => {
          tx.insert(categories)
            .values({
              id: 'cat-rollback',
              familyId: 'fam-1',
              type: 'income',
              name: '临时',
              isPreset: false,
              disabled: false,
              sort: 99,
            })
            .run();
          throw new Error('force rollback');
        }),
      ).toThrow('force rollback');

      const rolledBack = client.db
        .select()
        .from(categories)
        .where(eq(categories.id, 'cat-rollback'))
        .get();
      expect(rolledBack).toBeUndefined();
    } finally {
      client.close();
    }
  });
});

describe('security & HTTP foundation', () => {
  it('hashes passwords with Argon2id and creates SHA-256 token pairs', async () => {
    const hash = await hashPassword('MySecurePass123');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'MySecurePass123')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPass123')).toBe(false);
    expect(await verifyPassword('corrupted-hash', 'MySecurePass123')).toBe(false);

    const pairA = createTokenPair();
    const pairB = createTokenPair();
    expect(pairA.rawToken).not.toBe(pairB.rawToken);
    expect(pairA.tokenHash).toBe(hashToken(pairA.rawToken));
    expect(pairA.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('enforces CSRF guard, session auth hooks, error protocol, and health endpoint', async () => {
    const fixedNow = new Date('2026-12-24T12:00:00.000Z');
    const app = await createTestApp({ now: () => fixedNow });

    const sampleSchema = zod.object({
      amount: zod.string().min(1, '请输入金额'),
    });

    app.post('/api/_probe/validate', async (request) => {
      return parseOrThrow(sampleSchema, request.body);
    });
    app.get('/api/_probe/auth', { preHandler: requireAuthPreHandler }, async (request) => {
      return { userId: request.authContext?.user.id };
    });
    app.get('/api/_probe/admin', { preHandler: requireAdminPreHandler }, async (request) => {
      return { role: request.authContext?.user.role };
    });
    app.get('/api/_probe/conflict', async () => {
      throw new ConflictError();
    });

    try {
      const healthDefault = await app.inject({ method: 'GET', url: '/api/health' });
      expect(healthDefault.statusCode).toBe(200);
      expect(healthDefault.json()).toEqual({
        ok: true,
        timezone: 'Asia/Shanghai',
        today: '2026-12-24',
      });
      expect(healthDefault.headers['x-content-type-options']).toBe('nosniff');
      expect(healthDefault.headers['content-security-policy']).toContain("default-src 'self'");

      const csrfMissing = await app.inject({
        method: 'POST',
        url: '/api/_probe/validate',
        payload: { amount: '10' },
      });
      expect(csrfMissing.statusCode).toBe(403);
      expect(csrfMissing.json().code).toBe('FORBIDDEN');

      const csrfEvilOrigin = await app.inject({
        method: 'POST',
        url: '/api/_probe/validate',
        headers: {
          origin: 'https://evil.example',
          referer: `${TEST_ORIGIN}/index.html`,
        },
        payload: { amount: '10' },
      });
      expect(csrfEvilOrigin.statusCode).toBe(403);

      const csrfSameOriginFetch = await app.inject({
        method: 'POST',
        url: '/api/_probe/validate',
        headers: { 'sec-fetch-site': 'same-origin' },
        payload: { amount: '10' },
      });
      expect(csrfSameOriginFetch.statusCode).toBe(200);

      const csrfRefererOk = await app.inject({
        method: 'POST',
        url: '/api/_probe/validate',
        headers: { referer: `${TEST_ORIGIN}/ledger` },
        payload: { amount: '' },
      });
      expect(csrfRefererOk.statusCode).toBe(400);
      expect(csrfRefererOk.json()).toEqual({
        code: 'VALIDATION_ERROR',
        message: '请输入金额',
        fieldErrors: [{ field: 'amount', message: '请输入金额' }],
      });

      const conflictRes = await app.inject({ method: 'GET', url: '/api/_probe/conflict' });
      expect(conflictRes.statusCode).toBe(409);
      expect(conflictRes.json()).toEqual({
        code: 'VERSION_CONFLICT',
        message: '这笔刚被修改过，请刷新后再改',
      });

      const nowIso = fixedNow.toISOString();
      app.dbClient.db
        .insert(families)
        .values({
          id: 'fam-1',
          name: '测试家',
          timezone: 'America/Los_Angeles',
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      const healthCustomTz = await app.inject({ method: 'GET', url: '/api/health' });
      expect(healthCustomTz.json()).toEqual({
        ok: true,
        timezone: 'America/Los_Angeles',
        today: '2026-12-24',
      });

      app.dbClient.db
        .insert(users)
        .values([
          {
            id: 'u-admin',
            familyId: 'fam-1',
            email: 'admin@example.com',
            passwordHash: 'hash',
            nickname: '管理员',
            role: 'admin',
            status: 'active',
            createdAt: nowIso,
          },
          {
            id: 'u-member',
            familyId: 'fam-1',
            email: 'member@example.com',
            passwordHash: 'hash',
            nickname: '成员',
            role: 'member',
            status: 'active',
            createdAt: nowIso,
          },
          {
            id: 'u-removed',
            familyId: 'fam-1',
            email: 'removed@example.com',
            passwordHash: 'hash',
            nickname: '已移出',
            role: 'member',
            status: 'removed',
            createdAt: nowIso,
            removedAt: nowIso,
          },
        ])
        .run();

      const adminToken = createTokenPair();
      const memberToken = createTokenPair();
      const expiredToken = createTokenPair();
      const removedToken = createTokenPair();

      app.dbClient.db
        .insert(sessions)
        .values([
          {
            id: 'sess-admin',
            userId: 'u-admin',
            tokenHash: adminToken.tokenHash,
            expiresAt: '2027-01-23T12:00:00.000Z',
            createdAt: nowIso,
          },
          {
            id: 'sess-member',
            userId: 'u-member',
            tokenHash: memberToken.tokenHash,
            expiresAt: '2027-01-23T12:00:00.000Z',
            createdAt: nowIso,
          },
          {
            id: 'sess-expired',
            userId: 'u-admin',
            tokenHash: expiredToken.tokenHash,
            expiresAt: '2026-12-24T11:59:59.000Z',
            createdAt: nowIso,
          },
          {
            id: 'sess-removed',
            userId: 'u-removed',
            tokenHash: removedToken.tokenHash,
            expiresAt: '2027-01-23T12:00:00.000Z',
            createdAt: nowIso,
          },
        ])
        .run();

      const unauth = await app.inject({ method: 'GET', url: '/api/_probe/auth' });
      expect(unauth.statusCode).toBe(401);
      expect(unauth.json().code).toBe('UNAUTHORIZED');

      const adminRes = await app.inject({
        method: 'GET',
        url: '/api/_probe/admin',
        cookies: { family_finance_session: adminToken.rawToken },
      });
      expect(adminRes.statusCode).toBe(200);
      expect(adminRes.json()).toEqual({ role: 'admin' });

      const memberAuth = await app.inject({
        method: 'GET',
        url: '/api/_probe/auth',
        cookies: { family_finance_session: memberToken.rawToken },
      });
      expect(memberAuth.statusCode).toBe(200);
      expect(memberAuth.json()).toEqual({ userId: 'u-member' });

      const memberAdmin = await app.inject({
        method: 'GET',
        url: '/api/_probe/admin',
        cookies: { family_finance_session: memberToken.rawToken },
      });
      expect(memberAdmin.statusCode).toBe(403);
      expect(memberAdmin.json().code).toBe('FORBIDDEN');

      const expiredRes = await app.inject({
        method: 'GET',
        url: '/api/_probe/auth',
        cookies: { family_finance_session: expiredToken.rawToken },
      });
      expect(expiredRes.statusCode).toBe(401);

      const removedRes = await app.inject({
        method: 'GET',
        url: '/api/_probe/auth',
        cookies: { family_finance_session: removedToken.rawToken },
      });
      expect(removedRes.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('serves SPA fallback for non-API routes while returning JSON 404 for unknown /api/*', async () => {
    const staticDir = makeTempDir('family-finance-spa-');
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><h1>SPA</h1>', 'utf8');

    const app = await createTestApp({ staticDir });
    try {
      const spaRes = await app.inject({ method: 'GET', url: '/holdings/123' });
      expect(spaRes.statusCode).toBe(200);
      expect(spaRes.headers['content-type']).toContain('text/html');
      expect(spaRes.body).toContain('<h1>SPA</h1>');

      const api404 = await app.inject({ method: 'GET', url: '/api/non-existent' });
      expect(api404.statusCode).toBe(404);
      expect(api404.json()).toEqual({
        code: 'NOT_FOUND',
        message: '接口不存在',
      });
    } finally {
      await app.close();
    }
  });
});
