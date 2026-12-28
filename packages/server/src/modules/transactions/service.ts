import { randomUUID } from 'node:crypto';
import {
  MESSAGES,
  canMemberEditTransaction,
  categoryName,
  centsToDecimalString,
  datesWithRecords,
  dayTransactions,
  expenseBreakdown,
  isIsoDate,
  isIsoYearMonth,
  normalizeAmountText,
  nowStampInTimeZone,
  sumTransactions,
  toCents,
  transactionTypeSchema,
  validateTransactionDraft,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import type { CategoryRow, TransactionRow, UserRow } from '../../db/schema';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../http/errors';
import { parseOrThrow, throwIfFieldErrors } from '../../http/parse';
import type { AuthContext, AuthenticatedUser } from '../../security/auth-hook';
import { getFamilyToday, isWithinRestoreGrace } from '../common';
import * as txRepo from './repository';

const amountInputSchema = zod.union([zod.string(), zod.number()]).transform((value) =>
  typeof value === 'number' ? String(value) : value,
);

const dayQuerySchema = zod.object({
  date: zod.string().trim().optional(),
  memberId: zod.string().trim().optional(),
});

const monthQuerySchema = zod.object({
  month: zod.string().trim().optional(),
  memberId: zod.string().trim().optional(),
});

const createTransactionSchema = zod.object({
  id: zod.string().uuid({ message: '记录编号格式不正确' }).optional(),
  type: transactionTypeSchema,
  amount: amountInputSchema.optional().default(''),
  categoryId: zod.string().trim().optional().default(''),
  occurredOn: zod.string().trim().optional(),
  date: zod.string().trim().optional(),
  note: zod.string().optional().default(''),
});

const updateTransactionSchema = zod.object({
  version: zod
    .number({ required_error: '缺少记录版本号' })
    .int()
    .min(1, { message: '版本号无效' }),
  type: transactionTypeSchema.optional(),
  amount: amountInputSchema.optional(),
  categoryId: zod.string().trim().optional(),
  occurredOn: zod.string().trim().optional(),
  date: zod.string().trim().optional(),
  note: zod.string().optional(),
});

function enrichTransaction(
  row: TransactionRow,
  categoriesById: ReadonlyArray<CategoryRow>,
  usersById: ReadonlyMap<string, UserRow>,
  actor: AuthenticatedUser,
) {
  const creator = usersById.get(row.createdBy);
  return {
    id: row.id,
    type: row.type,
    amountCents: row.amountCents,
    categoryId: row.categoryId,
    categoryName: categoryName(categoriesById, row.categoryId),
    occurredOn: row.occurredOn,
    occurredAt: row.occurredAt,
    note: row.note,
    createdBy: row.createdBy,
    createdByNickname: creator?.nickname ?? '未知成员',
    createdByStatus: creator?.status ?? 'removed',
    updatedBy: row.updatedBy,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    canEdit: canMemberEditTransaction({
      actorUserId: actor.id,
      actorRole: actor.role,
      transactionCreatedBy: row.createdBy,
    }),
  };
}

function buildLookupContext(executor: DbExecutor, familyId: string) {
  const familyCategories = txRepo.listFamilyCategories(executor, familyId);
  const familyUsers = txRepo.listFamilyUsers(executor, familyId);
  const usersById = new Map(familyUsers.map((user) => [user.id, user]));
  return { familyCategories, usersById };
}

export function getDaySummary(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  rawQuery: unknown,
  now: Date,
) {
  const query = parseOrThrow(dayQuerySchema, rawQuery);
  const { today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const targetDate = query.date && query.date.length > 0 ? query.date : today;
  if (!isIsoDate(targetDate)) {
    throw new ValidationError('日期格式无效', [{ field: 'date', message: '日期格式无效' }]);
  }

  const memberId = query.memberId && query.memberId.length > 0 ? query.memberId : undefined;
  const rows = txRepo.listActiveDayTransactions(
    dbClient.db,
    authContext.user.familyId,
    targetDate,
    memberId,
  );
  const { familyCategories, usersById } = buildLookupContext(
    dbClient.db,
    authContext.user.familyId,
  );
  const ordered = dayTransactions(rows, targetDate);
  const totals = sumTransactions(ordered);

  return {
    date: targetDate,
    today,
    totals,
    items: ordered.map((row) =>
      enrichTransaction(row, familyCategories, usersById, authContext.user),
    ),
  };
}

export function getMonthSummary(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  rawQuery: unknown,
  now: Date,
) {
  const query = parseOrThrow(monthQuerySchema, rawQuery);
  const { today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const targetMonth = query.month && query.month.length > 0 ? query.month : today.slice(0, 7);
  if (!isIsoYearMonth(targetMonth)) {
    throw new ValidationError('月份格式无效', [{ field: 'month', message: '月份格式无效' }]);
  }

  const memberId = query.memberId && query.memberId.length > 0 ? query.memberId : undefined;
  const rows = txRepo.listActiveMonthTransactions(
    dbClient.db,
    authContext.user.familyId,
    targetMonth,
    memberId,
  );
  const familyCategories = txRepo.listFamilyCategories(dbClient.db, authContext.user.familyId);
  const totals = sumTransactions(rows);
  const breakdown = expenseBreakdown(rows, familyCategories, targetMonth);
  const activeDates = Array.from(datesWithRecords(rows, targetMonth)).sort();

  return {
    month: targetMonth,
    today,
    totals,
    expenseBreakdown: breakdown,
    activeDates,
  };
}

export function createTransaction(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(createTransactionSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { familyCategories, usersById } = buildLookupContext(tx, authContext.user.familyId);

    if (parsed.id) {
      const existing = txRepo.findTransactionById(tx, parsed.id);
      if (existing) {
        if (
          existing.familyId === authContext.user.familyId &&
          existing.createdBy === authContext.user.id &&
          existing.deletedAt === null
        ) {
          return {
            statusCode: 200 as const,
            body: {
              transaction: enrichTransaction(
                existing,
                familyCategories,
                usersById,
                authContext.user,
              ),
            },
          };
        }
        throw new ConflictError('记录编号已被使用');
      }
    }

    const effectiveDate = parsed.occurredOn ?? parsed.date ?? today;
    const errors = validateTransactionDraft(
      {
        type: parsed.type,
        amount: parsed.amount,
        categoryId: parsed.categoryId,
        date: effectiveDate,
        note: parsed.note,
      },
      {
        today,
        currency: family.currency,
        categories: familyCategories,
      },
    );
    throwIfFieldErrors(errors);

    const amountCents = toCents(normalizeAmountText(parsed.amount));
    const timePart = nowStampInTimeZone(family.timezone, now).slice(11, 19);
    const occurredAt = `${effectiveDate}T${timePart}`;

    const created = txRepo.insertTransaction(tx, {
      id: parsed.id ?? randomUUID(),
      familyId: authContext.user.familyId,
      type: parsed.type,
      amountCents,
      categoryId: parsed.categoryId,
      occurredOn: effectiveDate,
      occurredAt,
      note: parsed.note.trim(),
      createdBy: authContext.user.id,
      updatedBy: authContext.user.id,
      version: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    txRepo.upsertLastCategoryPreference(tx, authContext.user.id, parsed.type, parsed.categoryId);

    return {
      statusCode: 201 as const,
      body: {
        transaction: enrichTransaction(created, familyCategories, usersById, authContext.user),
      },
    };
  });
}

export function updateTransaction(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  transactionId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(updateTransactionSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const existing = txRepo.findFamilyTransaction(tx, authContext.user.familyId, transactionId);
    if (!existing) {
      throw new NotFoundError('记录不存在');
    }

    if (
      !canMemberEditTransaction({
        actorUserId: authContext.user.id,
        actorRole: authContext.user.role,
        transactionCreatedBy: existing.createdBy,
      })
    ) {
      throw new ForbiddenError('无权修改他人记录');
    }

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { familyCategories, usersById } = buildLookupContext(tx, authContext.user.familyId);

    const nextType = parsed.type ?? existing.type;
    const nextAmount =
      parsed.amount ?? centsToDecimalString(existing.amountCents, family.currency);
    const nextCategoryId = parsed.categoryId ?? existing.categoryId;
    const nextDate = parsed.occurredOn ?? parsed.date ?? existing.occurredOn;
    const nextNote = parsed.note !== undefined ? parsed.note : existing.note;

    const errors = validateTransactionDraft(
      {
        type: nextType,
        amount: nextAmount,
        categoryId: nextCategoryId,
        date: nextDate,
        note: nextNote,
      },
      {
        today,
        currency: family.currency,
        categories: familyCategories,
        originalCategoryId: existing.categoryId,
      },
    );
    throwIfFieldErrors(errors);

    const nextAmountCents = toCents(normalizeAmountText(nextAmount));
    const originalTimePart = existing.occurredAt.slice(11, 19);
    const nextOccurredAt = `${nextDate}T${originalTimePart}`;

    const updated = txRepo.updateTransactionWithOptimisticLock(tx, {
      id: existing.id,
      familyId: authContext.user.familyId,
      expectedVersion: parsed.version,
      type: nextType,
      amountCents: nextAmountCents,
      categoryId: nextCategoryId,
      occurredOn: nextDate,
      occurredAt: nextOccurredAt,
      note: nextNote.trim(),
      updatedBy: authContext.user.id,
      updatedAt: nowIso,
    });

    if (!updated) {
      throw new ConflictError(MESSAGES.versionConflict);
    }

    return {
      transaction: enrichTransaction(updated, familyCategories, usersById, authContext.user),
    };
  });
}

export function deleteTransaction(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  transactionId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  dbClient.transactionImmediate((tx) => {
    const existing = txRepo.findFamilyTransaction(tx, authContext.user.familyId, transactionId);
    if (!existing) {
      throw new NotFoundError('记录不存在');
    }

    if (
      !canMemberEditTransaction({
        actorUserId: authContext.user.id,
        actorRole: authContext.user.role,
        transactionCreatedBy: existing.createdBy,
      })
    ) {
      throw new ForbiddenError('无权删除他人记录');
    }

    const changed = txRepo.softDeleteTransaction(
      tx,
      authContext.user.familyId,
      existing.id,
      authContext.user.id,
      nowIso,
    );
    if (changed === 0) {
      throw new NotFoundError('记录不存在');
    }
  });

  return { ok: true, id: transactionId, deletedAt: nowIso };
}

export function restoreTransaction(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  transactionId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const existing = txRepo.findFamilyTransaction(
      tx,
      authContext.user.familyId,
      transactionId,
      true,
    );
    if (!existing) {
      throw new NotFoundError('记录不存在');
    }

    if (
      !canMemberEditTransaction({
        actorUserId: authContext.user.id,
        actorRole: authContext.user.role,
        transactionCreatedBy: existing.createdBy,
      })
    ) {
      throw new ForbiddenError('无权恢复他人记录');
    }

    const { familyCategories, usersById } = buildLookupContext(tx, authContext.user.familyId);

    if (existing.deletedAt === null) {
      return {
        transaction: enrichTransaction(existing, familyCategories, usersById, authContext.user),
      };
    }

    if (!isWithinRestoreGrace(existing.deletedAt, now)) {
      throw new ValidationError('已超过撤销时限，无法恢复');
    }

    const restored = txRepo.restoreTransaction(
      tx,
      authContext.user.familyId,
      existing.id,
      authContext.user.id,
      nowIso,
    );
    if (!restored) {
      throw new NotFoundError('记录不存在');
    }

    return {
      transaction: enrichTransaction(restored, familyCategories, usersById, authContext.user),
    };
  });
}
