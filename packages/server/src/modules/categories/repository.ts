import { and, asc, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { TransactionType } from '@family-finance/shared';
import type { DbExecutor } from '../../db/client';
import { categories, transactions, type CategoryRow } from '../../db/schema';

export function listFamilyCategories(executor: DbExecutor, familyId: string): CategoryRow[] {
  return executor
    .select()
    .from(categories)
    .where(eq(categories.familyId, familyId))
    .orderBy(asc(categories.type), asc(categories.sort), asc(categories.name))
    .all();
}

export function findFamilyCategory(
  executor: DbExecutor,
  familyId: string,
  categoryId: string,
): CategoryRow | undefined {
  return executor
    .select()
    .from(categories)
    .where(and(eq(categories.familyId, familyId), eq(categories.id, categoryId)))
    .limit(1)
    .get();
}

export function getUsedCategoryIds(
  executor: DbExecutor,
  familyId: string,
  cutoffIso: string,
): Set<string> {
  const rows = executor
    .selectDistinct({ categoryId: transactions.categoryId })
    .from(transactions)
    .where(
      and(
        eq(transactions.familyId, familyId),
        or(isNull(transactions.deletedAt), gte(transactions.deletedAt, cutoffIso)),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.categoryId));
}

export function isCategoryInUse(
  executor: DbExecutor,
  familyId: string,
  categoryId: string,
  cutoffIso: string,
): boolean {
  const row = executor
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.familyId, familyId),
        eq(transactions.categoryId, categoryId),
        or(isNull(transactions.deletedAt), gte(transactions.deletedAt, cutoffIso)),
      ),
    )
    .limit(1)
    .get();
  return Boolean(row);
}

export function getMaxCategorySort(
  executor: DbExecutor,
  familyId: string,
  type: TransactionType,
): number {
  const row = executor
    .select({ maxSort: sql<number>`coalesce(max(${categories.sort}), 0)` })
    .from(categories)
    .where(and(eq(categories.familyId, familyId), eq(categories.type, type)))
    .get();
  return row?.maxSort ?? 0;
}

export function insertCategory(
  executor: DbExecutor,
  values: typeof categories.$inferInsert,
): CategoryRow {
  return executor.insert(categories).values(values).returning().get();
}

export function updateCategoryDisabled(
  executor: DbExecutor,
  familyId: string,
  categoryId: string,
  disabled: boolean,
): CategoryRow | undefined {
  return executor
    .update(categories)
    .set({ disabled })
    .where(and(eq(categories.familyId, familyId), eq(categories.id, categoryId)))
    .returning()
    .get();
}

export function purgeExpiredDeletedTransactionsForCategory(
  executor: DbExecutor,
  familyId: string,
  categoryId: string,
  cutoffIso: string,
): void {
  executor
    .delete(transactions)
    .where(
      and(
        eq(transactions.familyId, familyId),
        eq(transactions.categoryId, categoryId),
        isNotNull(transactions.deletedAt),
        lt(transactions.deletedAt, cutoffIso),
      ),
    )
    .run();
}

export function deleteCategory(
  executor: DbExecutor,
  familyId: string,
  categoryId: string,
): number {
  const result = executor
    .delete(categories)
    .where(and(eq(categories.familyId, familyId), eq(categories.id, categoryId)))
    .run();
  return result.changes;
}
