import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import { accountMovements, accounts, holdingEvents, holdings, transactions, type AccountRow } from '../../db/schema';

export function listFamilyAccounts(db: DbExecutor, familyId: string) {
  return db.select().from(accounts)
    .where(eq(accounts.familyId, familyId))
    .orderBy(asc(accounts.name), asc(accounts.ownerUserId))
    .all();
}

export function findAccount(db: DbExecutor, familyId: string, id: string) {
  return db.select().from(accounts)
    .where(and(eq(accounts.familyId, familyId), eq(accounts.id, id)))
    .get();
}

// Restrict detail reads to one account. Never load unassigned historical entries as cash.
export function readChanges(db: DbExecutor, familyId: string, accountId?: string) {
  const movements = db.select().from(accountMovements)
    .where(and(
      eq(accountMovements.familyId, familyId),
      accountId ? or(
        eq(accountMovements.fromAccountId, accountId),
        eq(accountMovements.toAccountId, accountId),
      ) : undefined,
    )).all();
  const entries = db.select({
    id: transactions.id,
    accountId: transactions.accountId,
    type: transactions.type,
    amountCents: transactions.amountCents,
    occurredOn: transactions.occurredOn,
    createdAt: transactions.createdAt,
    note: transactions.note,
  }).from(transactions)
    .where(and(
      eq(transactions.familyId, familyId),
      isNull(transactions.deletedAt),
      accountId ? eq(transactions.accountId, accountId) : isNotNull(transactions.accountId),
    )).all();
  return { movements, transactions: entries };
}

// Account pages only need cash-linked events. Exclude both kinds of soft deletion
// so deleting / restoring a position has the same effect as reversing all its flows.
export function readAccountChanges(db: DbExecutor, familyId: string, accountId?: string) {
  const investmentEvents = db.select({
    id: holdingEvents.id,
    holdingId: holdingEvents.holdingId,
    holdingName: holdings.name,
    accountId: holdingEvents.accountId,
    type: holdingEvents.type,
    amountCents: holdingEvents.amountCents,
    feeCents: holdingEvents.feeCents,
    reinvest: holdingEvents.reinvest,
    occurredOn: holdingEvents.occurredOn,
    createdAt: holdingEvents.createdAt,
    seq: holdingEvents.seq,
  }).from(holdingEvents)
    .innerJoin(holdings, eq(holdings.id, holdingEvents.holdingId))
    .where(and(
      eq(holdings.familyId, familyId),
      isNull(holdings.deletedAt),
      isNull(holdingEvents.deletedAt),
      accountId ? eq(holdingEvents.accountId, accountId) : isNotNull(holdingEvents.accountId),
    )).all();
  return { ...readChanges(db, familyId, accountId), investmentEvents };
}

export function insertAccount(db: DbExecutor, account: typeof accounts.$inferInsert) {
  db.insert(accounts).values(account).run();
}

// Each account's version guards both metadata and its entire balance history.
export function touchAccount(
  db: DbExecutor,
  account: AccountRow,
  patch: Partial<Pick<AccountRow, 'name' | 'openedOn' | 'archivedAt'>> = {},
) {
  return db.update(accounts)
    .set({ ...patch, version: sql`${accounts.version} + 1` })
    .where(and(
      eq(accounts.familyId, account.familyId),
      eq(accounts.id, account.id),
      eq(accounts.version, account.version),
    )).run().changes;
}

export function insertMovement(db: DbExecutor, movement: typeof accountMovements.$inferInsert) {
  db.insert(accountMovements).values(movement).run();
}
