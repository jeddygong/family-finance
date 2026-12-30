import { randomUUID } from 'node:crypto';
import {
  buildFamilyCsvFilename,
  filterTransactionsByMember,
  formatFamilyTransactionsCsv,
  validateAndParseImportCsv,
  type CsvLocale,
  type TransactionType,
} from '@family-finance/shared';
import type { DatabaseClient } from '../../db/client';
import { ValidationError } from '../../http/errors';
import type { AuthContext } from '../../security/auth-hook';
import * as categoriesRepo from '../categories/repository';
import { getFamilyToday } from '../common';
import * as txRepo from '../transactions/repository';

export function exportFamilyCsv(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  now: Date,
  locale: CsvLocale = 'zh-CN',
  memberId?: string,
): { filename: string; content: string } {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const activeTransactions = txRepo.listAllActiveFamilyTransactions(
    dbClient.db,
    authContext.user.familyId,
  );
  const familyCategories = txRepo.listFamilyCategories(dbClient.db, authContext.user.familyId);
  const familyUsers = txRepo.listFamilyUsers(dbClient.db, authContext.user.familyId);
  const memberNicknamesById = new Map(familyUsers.map((user) => [user.id, user.nickname]));

  return {
    filename: buildFamilyCsvFilename(today, locale),
    content: formatFamilyTransactionsCsv(
      memberId ? filterTransactionsByMember(activeTransactions, memberId) : activeTransactions,
      familyCategories,
      memberNicknamesById,
      family.currency,
      locale,
    ),
  };
}

export function importFamilyCsv(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  rawCsv: string,
  now: Date,
): { importedCount: number; skippedDuplicateCount: number } {
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const existingRecordIds = new Set(txRepo.listAllTransactionIds(tx));

    const parsed = validateAndParseImportCsv(rawCsv, {
      today,
      currency: family.currency,
      existingRecordIds,
    });

    if (!parsed.ok) {
      const fieldErrors = parsed.errors.map((err) => ({
        field: `line:${err.line}`,
        message: `第 ${err.line} 行：${err.message}`,
      }));
      throw new ValidationError(
        fieldErrors[0]?.message ?? 'CSV 导入校验失败',
        fieldErrors,
      );
    }

    const familyCategories = txRepo.listFamilyCategories(tx, authContext.user.familyId);
    const categoryIdByKey = new Map<string, string>();
    const maxSortByType: Record<TransactionType, number> = {
      expense: 0,
      income: 0,
    };

    for (const category of familyCategories) {
      categoryIdByKey.set(`${category.type}:${category.name}`, category.id);
      if (category.sort > maxSortByType[category.type]) {
        maxSortByType[category.type] = category.sort;
      }
    }

    const familyUsers = txRepo.listFamilyUsers(tx, authContext.user.familyId);
    const userIdByNickname = new Map(familyUsers.map((user) => [user.nickname, user.id]));

    for (const row of parsed.rows) {
      const catKey = `${row.type}:${row.categoryName}`;
      let categoryId = categoryIdByKey.get(catKey);
      if (!categoryId) {
        maxSortByType[row.type] += 1;
        const createdCategory = categoriesRepo.insertCategory(tx, {
          id: randomUUID(),
          familyId: authContext.user.familyId,
          type: row.type,
          name: row.categoryName,
          isPreset: false,
          disabled: false,
          sort: maxSortByType[row.type],
        });
        categoryId = createdCategory.id;
        categoryIdByKey.set(catKey, categoryId);
      }

      const createdBy =
        (row.recordedByNickname ? userIdByNickname.get(row.recordedByNickname) : undefined) ??
        authContext.user.id;

      txRepo.insertTransaction(tx, {
        id: row.id,
        familyId: authContext.user.familyId,
        type: row.type,
        amountCents: row.amountCents,
        categoryId,
        occurredOn: row.occurredOn,
        occurredAt: row.occurredAt,
        note: row.note,
        createdBy,
        updatedBy: authContext.user.id,
        version: 1,
        deletedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    return {
      importedCount: parsed.rows.length,
      skippedDuplicateCount: parsed.skippedDuplicateCount,
    };
  });
}
