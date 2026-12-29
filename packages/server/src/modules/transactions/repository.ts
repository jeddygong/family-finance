import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { TransactionType } from '@family-finance/shared';
import type { DbExecutor } from '../../db/client';
import {
  categories,
  transactions,
  userPreferences,
  users,
  type CategoryRow,
  type TransactionRow,
  type UserRow,
} from '../../db/schema';

export function findTransactionById(
  executor: DbExecutor,
  id: string,
): TransactionRow | undefined {
  return executor.select().from(transactions).where(eq(transactions.id, id)).limit(1).get();
}

export function findFamilyTransaction(
  executor: DbExecutor,
  familyId: string,
  id: string,
  includeDeleted = false,
): TransactionRow | undefined {
  const condition = includeDeleted
    ? and(eq(transactions.familyId, familyId), eq(transactions.id, id))
    : and(eq(transactions.familyId, familyId), eq(transactions.id, id), isNull(transactions.deletedAt));
  return executor.select().from(transactions).where(condition).limit(1).get();
}

export function listRecentTransactions(executor: DbExecutor, familyId: string, today: string, memberId?: string) {
  return executor.select().from(transactions).where(and(
    eq(transactions.familyId, familyId),
    memberId ? eq(transactions.createdBy, memberId) : undefined,
    isNull(transactions.deletedAt),
    lte(transactions.occurredOn, today),
  )).orderBy(desc(transactions.occurredOn), desc(transactions.occurredAt),
    desc(transactions.createdAt), desc(transactions.id)).limit(6).all();
}

export function listActiveDayTransactions(
  executor: DbExecutor,
  familyId: string,
  isoDate: string,
  memberId?: string,
): TransactionRow[] {
  const conditions = [
    eq(transactions.familyId, familyId),
    eq(transactions.occurredOn, isoDate),
    isNull(transactions.deletedAt),
  ];
  if (memberId) {
    conditions.push(eq(transactions.createdBy, memberId));
  }
  return executor
    .select()
    .from(transactions)
    .where(and(...conditions))
    .all();
}

export function listActiveMonthTransactions(
  executor: DbExecutor,
  familyId: string,
  yearMonth: string,
  memberId?: string,
): TransactionRow[] {
  const conditions = [
    eq(transactions.familyId, familyId),
    gte(transactions.occurredOn, `${yearMonth}-01`),
    lte(transactions.occurredOn, `${yearMonth}-31`),
    isNull(transactions.deletedAt),
  ];
  if (memberId) {
    conditions.push(eq(transactions.createdBy, memberId));
  }
  return executor
    .select()
    .from(transactions)
    .where(and(...conditions))
    .all();
}

export function listAllActiveFamilyTransactions(
  executor: DbExecutor,
  familyId: string,
): TransactionRow[] {
  return executor
    .select()
    .from(transactions)
    .where(and(eq(transactions.familyId, familyId), isNull(transactions.deletedAt)))
    .all();
}

export function listAllTransactionIds(executor: DbExecutor): string[] {
  return executor
    .select({ id: transactions.id })
    .from(transactions)
    .all()
    .map((row) => row.id);
}

export function listFamilyCategories(executor: DbExecutor, familyId: string): CategoryRow[] {
  return executor.select().from(categories).where(eq(categories.familyId, familyId)).all();
}

export function listFamilyUsers(executor: DbExecutor, familyId: string): UserRow[] {
  return executor.select().from(users).where(eq(users.familyId, familyId)).all();
}

export function insertTransaction(
  executor: DbExecutor,
  values: typeof transactions.$inferInsert,
): TransactionRow {
  return executor.insert(transactions).values(values).returning().get();
}

export function updateTransactionWithOptimisticLock(
  executor: DbExecutor,
  options: {
    id: string;
    familyId: string;
    expectedVersion: number;
    type: TransactionType;
    amountCents: number;
    categoryId: string;
    accountId: string | null;
    occurredOn: string;
    occurredAt: string;
    note: string;
    updatedBy: string;
    updatedAt: string;
  },
): TransactionRow | undefined {
  return executor
    .update(transactions)
    .set({
      type: options.type,
      amountCents: options.amountCents,
      categoryId: options.categoryId,
      accountId: options.accountId,
      occurredOn: options.occurredOn,
      occurredAt: options.occurredAt,
      note: options.note,
      updatedBy: options.updatedBy,
      updatedAt: options.updatedAt,
      version: sql`${transactions.version} + 1`,
    })
    .where(
      and(
        eq(transactions.id, options.id),
        eq(transactions.familyId, options.familyId),
        eq(transactions.version, options.expectedVersion),
        isNull(transactions.deletedAt),
      ),
    )
    .returning()
    .get();
}

export function softDeleteTransaction(
  executor: DbExecutor,
  familyId: string,
  id: string,
  actorId: string,
  nowIso: string,
): number {
  const result = executor
    .update(transactions)
    .set({
      deletedAt: nowIso,
      updatedBy: actorId,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(transactions.familyId, familyId),
        eq(transactions.id, id),
        isNull(transactions.deletedAt),
      ),
    )
    .run();
  return result.changes;
}

export function restoreTransaction(
  executor: DbExecutor,
  familyId: string,
  id: string,
  actorId: string,
  nowIso: string,
): TransactionRow | undefined {
  return executor
    .update(transactions)
    .set({
      deletedAt: null,
      updatedBy: actorId,
      updatedAt: nowIso,
    })
    .where(and(eq(transactions.familyId, familyId), eq(transactions.id, id)))
    .returning()
    .get();
}

export function upsertLastCategoryPreference(
  executor: DbExecutor,
  userId: string,
  type: TransactionType,
  categoryId: string,
): void {
  if (type === 'expense') {
    executor
      .insert(userPreferences)
      .values({
        userId,
        lastExpenseCategoryId: categoryId,
        lastIncomeCategoryId: null,
        lastInstitutionId: null,
      })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { lastExpenseCategoryId: categoryId },
      })
      .run();
    return;
  }

  executor
    .insert(userPreferences)
    .values({
      userId,
      lastExpenseCategoryId: null,
      lastIncomeCategoryId: categoryId,
      lastInstitutionId: null,
    })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: { lastIncomeCategoryId: categoryId },
    })
    .run();
}
