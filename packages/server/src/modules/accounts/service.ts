import { randomUUID } from 'node:crypto';
import {
  ACCOUNT_TYPES,
  buildAccountHistory,
  computeHoldingSummary,
  computeWealth,
  countChars,
  normalizeAmountText,
  sumLinkedMarketCents,
  toCents,
  validateAmount,
  validateDate,
  validateNote,
  validateValuationAmount,
  type AccountListItem,
  type AccountOption,
  type AccountView,
  type CurrencyCode,
  type LinkedHolding,
  type WealthOverview,
} from '@family-finance/shared';
import { z } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import type { AccountRow } from '../../db/schema';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import type { AuthenticatedUser } from '../../security/auth-hook';
import { getFamilyToday, hasControlChars, isSqliteUniqueError } from '../common';
import { accountHoldingHistories, familyHoldingHistories } from '../holdings/repository';
import { listFamilyUsers } from '../transactions/repository';
import * as repo from './repository';

const name = z.string().trim().refine(
  (value) => !hasControlChars(value) && value.length > 0 && countChars(value) <= 32,
  '账户名称需为 1–32 个字',
);
const version = z.number().int().positive();
const accountId = z.string().trim().min(1, '请选择账户');
const createSchema = z.object({
  name,
  type: z.enum(ACCOUNT_TYPES, { errorMap: () => ({ message: '请选择账户类型' }) }),
  ownerUserId: z.string().trim().min(1, '请选择有效的家庭成员'),
  openingAmount: z.string().trim(),
  openedOn: z.string().trim(),
}).strict();

const updateSchema = z.object({
  version,
  name: name.optional(),
  openedOn: z.string().trim().optional(),
  archived: z.boolean().optional(),
}).strict().refine(
  (value) => value.name !== undefined || value.openedOn !== undefined || value.archived !== undefined,
  '请提供账户名称、期初日期或归档状态',
);

const movement = z.object({
  amount: z.string().trim(),
  occurredOn: z.string().trim(),
  note: z.string().trim().default(''),
});
const adjustmentSchema = movement.extend({ version }).strict();
const transferSchema = movement.extend({
  fromAccountId: accountId, fromVersion: version,
  toAccountId: accountId, toVersion: version,
}).strict();
const wealthQuery = z.object({ memberId: z.string().trim().optional() });

function check(field: string, error: string) {
  if (error) throw new ValidationError(error, [{ field, message: error }]);
}

type AccountActor = Pick<AuthenticatedUser, 'id' | 'familyId' | 'role'>;

export function canManageAccount(actor: AccountActor, account: Pick<AccountRow, 'ownerUserId'>) {
  return actor.role === 'admin' || account.ownerUserId === actor.id;
}

function requireWritable(
  db: DbExecutor,
  actor: AccountActor,
  id: string,
  expectedVersion?: number,
  allowArchived = false,
) {
  const account = repo.findAccount(db, actor.familyId, id);
  if (!account) throw new NotFoundError('账户不存在');
  if (!canManageAccount(actor, account)) throw new ForbiddenError('无权操作此账户');
  if (expectedVersion !== undefined && account.version !== expectedVersion) throw new ConflictError();
  if (!allowArchived && account.archivedAt) check('accountId', '账户已归档，请先取消归档');
  return account;
}

// The caller holds the same immediate SQLite transaction as the linked ledger mutation.
export function touchLinkedAccount(
  db: DbExecutor,
  actor: AccountActor,
  id: string,
  occurredOn?: string,
  expectedVersion?: number,
) {
  const account = requireWritable(db, actor, id, expectedVersion);
  if (occurredOn && occurredOn < account.openedOn) check('occurredOn', '日期不能早于开户日期');
  if (!repo.touchAccount(db, account)) throw new ConflictError();
  return account;
}

function accountViews(
  db: DbExecutor,
  actor: AuthenticatedUser,
  accounts: AccountRow[],
  balances: ReadonlyMap<string, number>,
): AccountView[] {
  const owners = new Map(listFamilyUsers(db, actor.familyId).map((user) => [user.id, user.nickname]));
  return accounts.map(({ familyId, ...account }) => ({
    ...account,
    ownerNickname: owners.get(account.ownerUserId) ?? '',
    canEdit: canManageAccount(actor, account),
    balanceCents: balances.get(account.id) ?? 0,
  }));
}

export function getWealth(
  client: DatabaseClient,
  actor: AuthenticatedUser,
  query: unknown,
  now: Date,
): WealthOverview {
  const { memberId } = parseOrThrow(wealthQuery, query);
  return client.db.transaction((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    const owned = (row: { ownerUserId: string }) => !memberId || row.ownerUserId === memberId;
    const accounts = repo.listFamilyAccounts(db, family.id).filter(owned);
    const { current, history, balances } = computeWealth({
      today,
      currency: family.currency,
      accounts,
      ...repo.readChanges(db, family.id),
      holdings: familyHoldingHistories(db, family.id, owned),
    });
    return {
      today,
      updatedAt: now.toISOString(),
      current,
      history,
      accounts: accountViews(db, actor, accounts, balances),
    };
  });
}

// The transaction form needs only valid choices. Keep this frequent read
// independent of the number of ledger entries and historical valuations.
export function listAccountOptions(client: DatabaseClient, actor: AuthenticatedUser): { items: AccountOption[] } {
  const accounts = repo.listFamilyAccounts(client.db, actor.familyId)
    .filter(account => !account.archivedAt && canManageAccount(actor, account));
  const owners = new Map(listFamilyUsers(client.db, actor.familyId).map(user => [user.id, user.nickname]));
  return { items: accounts.map(({ id, name, type, openedOn, ownerUserId }) => ({
    id, name, type, openedOn, ownerUserId, ownerNickname: owners.get(ownerUserId) ?? '',
  })) };
}

// Use the default account for attribution, even when a trade settled elsewhere.
function linkedHoldingsByAccount(
  db: DbExecutor, family: { id: string; currency: CurrencyCode }, today: string, accountId?: string,
) {
  const grouped = new Map<string, LinkedHolding[]>();
  for (const { holding, events } of accountHoldingHistories(db, family.id, accountId)) {
    const id = holding.defaultAccountId;
    if (!id) continue;
    const current = events.filter(event => event.occurredOn <= today);
    if (!current.length) continue;
    const summary = computeHoldingSummary(holding, current, today, family.currency);
    if (summary.status === 'settled') continue;
    const items = grouped.get(id) ?? [];
    items.push({
      id: holding.id, name: holding.name, institutionName: holding.institutionName,
      marketCents: summary.currentMarketCents, cumulativeGainCents: summary.cumulativeGainCents,
    });
    grouped.set(id, items);
  }
  return grouped;
}

export function listAccounts(client: DatabaseClient, actor: AuthenticatedUser, now: Date) {
  return client.db.transaction((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    const accounts = repo.listFamilyAccounts(db, family.id);
    const { balances } = computeWealth({
      today, currency: family.currency, accounts, ...repo.readAccountChanges(db, family.id),
    });
    const linked = linkedHoldingsByAccount(db, family, today);
    const items: AccountListItem[] = accountViews(db, actor, accounts, balances).map(account => ({
      ...account,
      linkedMarketCents: sumLinkedMarketCents(linked.get(account.id) ?? []),
    }));
    return { today, items };
  });
}

export function getAccount(client: DatabaseClient, actor: AuthenticatedUser, id: string, now: Date) {
  return client.db.transaction((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    const accounts = repo.listFamilyAccounts(db, family.id);
    const account = accounts.find((item) => item.id === id);
    if (!account) throw new NotFoundError('账户不存在');
    const changes = repo.readAccountChanges(db, family.id, id);
    const { balances } = computeWealth({
      today, currency: family.currency, accounts: [account], ...changes,
    });
    return {
      today,
      account: accountViews(db, actor, [account], balances)[0]!,
      linkedHoldings: linkedHoldingsByAccount(db, family, today, id).get(id) ?? [],
      items: buildAccountHistory(id, accounts, changes.movements, changes.transactions, changes.investmentEvents, today),
    };
  });
}

function saveAccount(save: () => void) {
  try {
    save();
  } catch (error) {
    if (isSqliteUniqueError(error)) check('name', '该成员已有同名账户');
    throw error;
  }
}

export function createAccount(client: DatabaseClient, actor: AuthenticatedUser, input: unknown, now: Date) {
  const parsed = parseOrThrow(createSchema, input);
  return client.transactionImmediate((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    if (actor.role !== 'admin' && parsed.ownerUserId !== actor.id) {
      throw new ForbiddenError('无权操作此账户');
    }
    if (!listFamilyUsers(db, family.id).some((u) => u.id === parsed.ownerUserId && u.status === 'active')) {
      check('ownerUserId', '请选择有效的家庭成员');
    }
    check('openedOn', validateDate(parsed.openedOn, today));
    check('openingAmount', validateValuationAmount(parsed.openingAmount, family.currency));
    saveAccount(() => repo.insertAccount(db, {
      id: randomUUID(),
      familyId: family.id,
      name: parsed.name,
      type: parsed.type,
      ownerUserId: parsed.ownerUserId,
      openingCents: toCents(normalizeAmountText(parsed.openingAmount)),
      openedOn: parsed.openedOn,
    }));
    return { ok: true };
  });
}

export function updateAccount(
  client: DatabaseClient,
  actor: AuthenticatedUser,
  id: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(updateSchema, input);
  return client.transactionImmediate((db) => {
    const account = requireWritable(db, actor, id, parsed.version, true);
    const openedOn = parsed.openedOn ?? account.openedOn;
    if (openedOn !== account.openedOn) {
      if (account.archivedAt) check('openedOn', '账户已归档，请先取消归档');
      const { today } = getFamilyToday(db, actor.familyId, now);
      check('openedOn', validateDate(openedOn, today));
      // Moving the opening forward must never exclude an existing cash flow.
      if (openedOn > account.openedOn) {
        const changes = repo.readAccountChanges(db, actor.familyId, id);
        const beforeOpening = (item: { occurredOn: string }) => item.occurredOn < openedOn;
        if (changes.transactions.some(beforeOpening) || changes.movements.some(beforeOpening)
          || changes.investmentEvents.some(beforeOpening)) {
          check('openedOn', '期初日期不能晚于该账户的第一笔流水');
        }
      }
    }
    if (parsed.archived && !account.archivedAt) {
      const { today, family } = getFamilyToday(db, actor.familyId, now);
      const changes = repo.readAccountChanges(db, family.id, id);
      const { balances } = computeWealth({
        today, currency: family.currency, accounts: [account], ...changes,
      });
      // A time zone change can temporarily place an existing entry in tomorrow's calendar.
      if (balances.get(id) !== 0 || changes.movements.some((m) => m.occurredOn > today)
        || changes.transactions.some((t) => t.occurredOn > today)
        || changes.investmentEvents.some((event) => event.occurredOn > today)) {
        check('archived', '请先将账户余额调整为零');
      }
    }
    saveAccount(() => {
      const updated = repo.touchAccount(db, account, {
        name: parsed.name ?? account.name,
        openedOn,
        archivedAt: parsed.archived === undefined ? account.archivedAt
          : parsed.archived ? account.archivedAt ?? now.toISOString() : null,
      });
      if (!updated) throw new ConflictError();
    });
    return { ok: true };
  });
}

function movementFields(
  input: z.infer<typeof movement>,
  currency: CurrencyCode,
  today: string,
  signed: boolean,
) {
  check('occurredOn', validateDate(input.occurredOn, today));
  check('note', validateNote(input.note));
  // Convert the absolute text first: for -0.01 the fractional part must also be negative.
  const amount = signed ? input.amount.replace(/^[+-]/, '') : input.amount;
  check('amount', validateAmount(amount, currency));
  const cents = toCents(normalizeAmountText(amount));
  return {
    id: randomUUID(),
    occurredOn: input.occurredOn,
    amountCents: input.amount.startsWith('-') ? -cents : cents,
    note: input.note,
  };
}

export function adjustAccount(
  client: DatabaseClient,
  actor: AuthenticatedUser,
  id: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(adjustmentSchema, input);
  return client.transactionImmediate((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    const fields = movementFields(parsed, family.currency, today, true);
    touchLinkedAccount(db, actor, id, fields.occurredOn, parsed.version);
    repo.insertMovement(db, {
      ...fields, familyId: family.id, type: 'adjustment', toAccountId: id,
      createdBy: actor.id, createdAt: now.toISOString(),
    });
    return { ok: true };
  });
}

export function transferAccounts(client: DatabaseClient, actor: AuthenticatedUser, input: unknown, now: Date) {
  const parsed = parseOrThrow(transferSchema, input);
  return client.transactionImmediate((db) => {
    const { today, family } = getFamilyToday(db, actor.familyId, now);
    if (parsed.fromAccountId === parsed.toAccountId) check('toAccountId', '转出和转入账户不能相同');
    const fields = movementFields(parsed, family.currency, today, false);
    touchLinkedAccount(db, actor, parsed.fromAccountId, fields.occurredOn, parsed.fromVersion);
    touchLinkedAccount(db, actor, parsed.toAccountId, fields.occurredOn, parsed.toVersion);
    repo.insertMovement(db, {
      ...fields, familyId: family.id, type: 'transfer',
      fromAccountId: parsed.fromAccountId, toAccountId: parsed.toAccountId,
      createdBy: actor.id, createdAt: now.toISOString(),
    });
    return { ok: true };
  });
}
