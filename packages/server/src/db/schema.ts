import type {
  AccountType, BankProductSnapshot, CurrencyCode, GainColor, GlobalProvider, HoldingType, MarketFailure,
  MarketKeyProvider, MarketProviderId, MarketQuote,
} from '@family-finance/shared';
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const families = sqliteTable(
  'families',
  {
    id: text('id').primaryKey(),
    singletonKey: integer('singleton_key').notNull().default(1).unique(),
    name: text('name').notNull(),
    timezone: text('timezone').notNull().default('Asia/Shanghai'),
    currency: text('currency').$type<CurrencyCode>().notNull().default('CNY'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [check('families_singleton_key_check', sql`${table.singletonKey} = 1`)],
);

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    nickname: text('nickname').notNull(),
    role: text('role', { enum: ['admin', 'member'] }).notNull(),
    status: text('status', { enum: ['active', 'removed'] }).notNull().default('active'),
    createdAt: text('created_at').notNull(),
    removedAt: text('removed_at'),
  },
  (table) => [
    uniqueIndex('users_family_nickname_unique').on(table.familyId, table.nickname),
    index('users_family_status_idx').on(table.familyId, table.status),
    check('users_role_check', sql`${table.role} in ('admin', 'member')`),
    check('users_status_check', sql`${table.status} in ('active', 'removed')`),
  ],
);

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    type: text('type', { enum: ['expense', 'income'] }).notNull(),
    name: text('name').notNull(),
    isPreset: integer('is_preset', { mode: 'boolean' }).notNull().default(false),
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    sort: integer('sort').notNull().default(0),
  },
  (table) => [
    uniqueIndex('categories_family_type_name_unique').on(table.familyId, table.type, table.name),
    index('categories_family_type_sort_idx').on(table.familyId, table.type, table.sort),
    check('categories_type_check', sql`${table.type} in ('expense', 'income')`),
  ],
);

export const institutions = sqliteTable(
  'institutions',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    name: text('name').notNull(),
    isPreset: integer('is_preset', { mode: 'boolean' }).notNull().default(false),
    sort: integer('sort').notNull().default(0),
  },
  (table) => [uniqueIndex('institutions_family_name_unique').on(table.familyId, table.name)],
);

export const bankMappings = sqliteTable(
  'bank_mappings',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull().references(() => families.id),
    institutionId: text('institution_id').notNull().references(() => institutions.id, { onDelete: 'cascade' }),
    salesCode: text('sales_code').notNull(),
    chinaWealthRegCode: text('china_wealth_reg_code').notNull(),
    symbol: text('symbol').notNull(),
    name: text('name').notNull(),
  },
  (table) => [
    uniqueIndex('bank_mappings_link_unique').on(
      table.familyId, table.institutionId, table.salesCode, table.chinaWealthRegCode, table.symbol,
    ),
  ],
);

export const userPreferences = sqliteTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lastExpenseCategoryId: text('last_expense_category_id').references(() => categories.id, {
    onDelete: 'set null',
  }),
  lastIncomeCategoryId: text('last_income_category_id').references(() => categories.id, {
    onDelete: 'set null',
  }),
  lastInstitutionId: text('last_institution_id').references(() => institutions.id, {
    onDelete: 'set null',
  }),
  gainColor: text('gain_color').$type<GainColor>().notNull().default('red-up'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const actionTokens = sqliteTable(
  'action_tokens',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    type: text('type', { enum: ['invite', 'reset_password'] }).notNull(),
    targetUserId: text('target_user_id').references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    revokedAt: text('revoked_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('action_tokens_family_type_idx').on(table.familyId, table.type),
    index('action_tokens_target_user_idx').on(table.targetUserId),
    check('action_tokens_type_check', sql`${table.type} in ('invite', 'reset_password')`),
  ],
);

export const loginAttempts = sqliteTable('login_attempts', {
  key: text('key').primaryKey(),
  failCount: integer('fail_count').notNull().default(0),
  windowStartedAt: text('window_started_at').notNull(),
  lockedUntil: text('locked_until'),
  updatedAt: text('updated_at').notNull(),
});

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull().references(() => families.id),
    name: text('name').notNull(),
    type: text('type').$type<AccountType>().notNull(),
    ownerUserId: text('owner_user_id').notNull().references(() => users.id),
    openingCents: integer('opening_cents').notNull(),
    openedOn: text('opened_on').notNull(),
    archivedAt: text('archived_at'),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('accounts_family_owner_name_unique').on(table.familyId, table.ownerUserId, table.name),
    check('accounts_type_check', sql`${table.type} in ('bank', 'cash', 'wallet', 'credit', 'asset', 'loan')`),
    check('accounts_opening_check', sql`${table.openingCents} >= 0`),
    check('accounts_version_check', sql`${table.version} >= 1`),
  ],
);

// A transfer is one immutable row. The two account histories read opposite signs.
export const accountMovements = sqliteTable(
  'account_movements',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull().references(() => families.id),
    type: text('type', { enum: ['transfer', 'adjustment'] }).notNull(),
    fromAccountId: text('from_account_id').references(() => accounts.id),
    toAccountId: text('to_account_id').notNull().references(() => accounts.id),
    amountCents: integer('amount_cents').notNull(),
    occurredOn: text('occurred_on').notNull(),
    note: text('note').notNull().default(''),
    createdBy: text('created_by').notNull().references(() => users.id),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('account_movements_family_date_idx').on(table.familyId, table.occurredOn),
    index('account_movements_from_idx').on(table.fromAccountId),
    index('account_movements_to_idx').on(table.toAccountId),
    check('account_movements_kind_check', sql`
      (${table.type} = 'adjustment' and ${table.fromAccountId} is null and ${table.amountCents} != 0) or
      (${table.type} = 'transfer' and ${table.fromAccountId} is not null and
        ${table.fromAccountId} != ${table.toAccountId} and ${table.amountCents} > 0)
    `),
  ],
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    type: text('type', { enum: ['expense', 'income'] }).notNull(),
    amountCents: integer('amount_cents').notNull(),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id),
    accountId: text('account_id').references(() => accounts.id),
    occurredOn: text('occurred_on').notNull(),
    occurredAt: text('occurred_at').notNull(),
    note: text('note').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull().default(1),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('transactions_family_occurred_on_idx').on(table.familyId, table.occurredOn),
    index('transactions_family_creator_occurred_on_idx').on(
      table.familyId,
      table.createdBy,
      table.occurredOn,
    ),
    index('transactions_category_id_idx').on(table.categoryId),
    index('transactions_account_id_idx').on(table.accountId),
    check('transactions_type_check', sql`${table.type} in ('expense', 'income')`),
    check('transactions_amount_positive_check', sql`${table.amountCents} > 0`),
    check('transactions_version_positive_check', sql`${table.version} >= 1`),
  ],
);

export const holdings = sqliteTable(
  'holdings',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id')
      .notNull()
      .references(() => families.id),
    name: text('name').notNull(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id),
    type: text('type').$type<HoldingType>().notNull(),
    currency: text('currency').$type<CurrencyCode>().notNull().default('CNY'),
    symbol: text('symbol').notNull().default(''),
    exchange: text('exchange').notNull().default(''),
    chinaWealthRegCode: text('china_wealth_reg_code').notNull().default(''),
    salesCode: text('sales_code').notNull().default(''),
    bankProvider: text('bank_provider', { enum: ['icbc', 'cmb'] }),
    bankProduct: text('bank_product', { mode: 'json' }).$type<BankProductSnapshot>(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id),
    defaultAccountId: text('default_account_id').references(() => accounts.id),
    firstBoughtOn: text('first_bought_on').notNull(),
    maturityOn: text('maturity_on'),
    note: text('note').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull().default(1),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('holdings_family_institution_idx').on(table.familyId, table.institutionId),
    index('holdings_default_account_id_idx').on(table.defaultAccountId),
    check(
      'holdings_type_check',
      sql`${table.type} in ('demand', 'fixed', 'bank_wealth', 'usd_wealth', 'money_market', 'fund', 'stock', 'etf', 'gold', 'bond', 'other')`,
    ),
    check('holdings_version_positive_check', sql`${table.version} >= 1`),
  ],
);

export const holdingEvents = sqliteTable(
  'holding_events',
  {
    id: text('id').primaryKey(),
    holdingId: text('holding_id')
      .notNull()
      .references(() => holdings.id, { onDelete: 'cascade' }),
    type: text('type', {
      enum: ['buy_initial', 'buy_more', 'redeem_part', 'redeem_all', 'valuation', 'dividend'],
    }).notNull(),
    amountCents: integer('amount_cents').notNull(),
    accountId: text('account_id').references(() => accounts.id),
    feeCents: integer('fee_cents').notNull().default(0),
    // Original USD amounts and the exact rate applied to this event. Account
    // balances and reports continue to use amountCents and feeCents in CNY.
    usdAmountCents: integer('usd_amount_cents'),
    usdFeeCents: integer('usd_fee_cents'),
    usdCnyRate: text('usd_cny_rate'),
    reinvest: integer('reinvest', { mode: 'boolean' }).notNull().default(false),
    quantity: text('quantity'),
    unitPrice: text('unit_price'),
    provider: text('provider').$type<MarketProviderId>(),
    previousQuoteDate: text('previous_quote_date'),
    occurredOn: text('occurred_on').notNull(),
    seq: integer('seq').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull().default(1),
    deletedAt: text('deleted_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('holding_events_holding_date_seq_idx').on(table.holdingId, table.occurredOn, table.seq),
    index('holding_events_account_id_idx').on(table.accountId),
    check(
      'holding_events_type_check',
      sql`${table.type} in ('buy_initial', 'buy_more', 'redeem_part', 'redeem_all', 'valuation', 'dividend')`,
    ),
    check('holding_events_amount_non_negative_check', sql`${table.amountCents} >= 0`),
    check('holding_events_seq_positive_check', sql`${table.seq} >= 1`),
    check('holding_events_version_positive_check', sql`${table.version} >= 1`),
  ],
);

export const marketSettings = sqliteTable('market_settings', {
  familyId: text('family_id').primaryKey().references(() => families.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  chinaEnabled: integer('china_enabled', { mode: 'boolean' }).notNull(),
  chinaWealthEnabled: integer('china_wealth_enabled', { mode: 'boolean' }).notNull().default(false),
  bankEnabled: integer('bank_enabled', { mode: 'boolean' }).notNull().default(false),
  goldEnabled: integer('gold_enabled', { mode: 'boolean' }).notNull().default(false),
  globalProvider: text('global_provider').$type<GlobalProvider>().notNull(),
  autoSync: integer('auto_sync', { mode: 'boolean' }).notNull(),
  credentials: text('credentials', { mode: 'json' })
    .$type<Partial<Record<MarketKeyProvider, string>>>().notNull(),
  lastSyncAt: text('last_sync_at'),
});

export const marketStatus = sqliteTable('market_status', {
  holdingId: text('holding_id').primaryKey().references(() => holdings.id, { onDelete: 'cascade' }),
  instrument: text('instrument').notNull(),
  lastAttemptAt: text('last_attempt_at').notNull(),
  lastSuccessAt: text('last_success_at'),
  quoteDate: text('quote_date'),
  error: text('error').$type<MarketFailure>(),
});

export const marketCache = sqliteTable('market_cache', {
  instrument: text('instrument').primaryKey(),
  fetchedAt: integer('fetched_at').notNull(),
  quotes: text('quotes', { mode: 'json' }).$type<MarketQuote[]>().notNull(),
});

// A single household per installation. Track request timestamps even on errors and restarts.
export const marketRequests = sqliteTable('market_requests', {
  id: integer('id').primaryKey(),
  provider: text('provider').$type<MarketProviderId>().notNull(),
  requestedAt: integer('requested_at').notNull(),
}, (table) => [index('market_requests_time_idx').on(table.requestedAt)]);

export const schema = {
  marketSettings,
  marketStatus,
  marketCache,
  marketRequests,
  families,
  users,
  categories,
  institutions,
  userPreferences,
  sessions,
  actionTokens,
  loginAttempts,
  accounts,
  accountMovements,
  transactions,
  holdings,
  holdingEvents,
};

export type FamilyRow = typeof families.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type UserPreferencesRow = typeof userPreferences.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type ActionTokenRow = typeof actionTokens.$inferSelect;
export type LoginAttemptRow = typeof loginAttempts.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type AccountRow = typeof accounts.$inferSelect;
export type AccountMovementRow = typeof accountMovements.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;
export type InstitutionRow = typeof institutions.$inferSelect;
export type HoldingRow = typeof holdings.$inferSelect;
export type HoldingEventRow = typeof holdingEvents.$inferSelect;
