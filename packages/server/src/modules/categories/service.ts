import { randomUUID } from 'node:crypto';
import { transactionTypeSchema, validateCategoryName } from '@family-finance/shared';
import { z as zod } from 'zod';
import type { DatabaseClient } from '../../db/client';
import type { CategoryRow } from '../../db/schema';
import { NotFoundError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import type { AuthContext } from '../../security/auth-hook';
import { graceCutoffIso } from '../common';
import * as categoriesRepo from './repository';

const createCategorySchema = zod.object({
  type: transactionTypeSchema,
  name: zod.string({ required_error: '请输入分类名称' }),
});

const patchCategorySchema = zod.object({
  disabled: zod.boolean({ required_error: '请指定停用或启用状态' }),
});

function serializeCategory(category: CategoryRow, isUsed: boolean) {
  return {
    id: category.id,
    type: category.type,
    name: category.name,
    isPreset: category.isPreset,
    disabled: category.disabled,
    sort: category.sort,
    isUsed,
  };
}

export function listCategories(dbClient: DatabaseClient, authContext: AuthContext, now: Date) {
  const cutoffIso = graceCutoffIso(now);
  const rows = categoriesRepo.listFamilyCategories(dbClient.db, authContext.user.familyId);
  const usedIds = categoriesRepo.getUsedCategoryIds(
    dbClient.db,
    authContext.user.familyId,
    cutoffIso,
  );
  return {
    items: rows.map((row) => serializeCategory(row, usedIds.has(row.id))),
  };
}

export function createCategory(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
) {
  const parsed = parseOrThrow(createCategorySchema, input);

  const created = dbClient.transactionImmediate((tx) => {
    const existing = categoriesRepo.listFamilyCategories(tx, authContext.user.familyId);
    const nameError = validateCategoryName(parsed.name, parsed.type, existing);
    if (nameError) {
      throw new ValidationError(nameError, [{ field: 'name', message: nameError }]);
    }

    const maxSort = categoriesRepo.getMaxCategorySort(tx, authContext.user.familyId, parsed.type);
    return categoriesRepo.insertCategory(tx, {
      id: randomUUID(),
      familyId: authContext.user.familyId,
      type: parsed.type,
      name: parsed.name.trim(),
      isPreset: false,
      disabled: false,
      sort: maxSort + 1,
    });
  });

  return {
    category: serializeCategory(created, false),
  };
}

export function updateCategory(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  categoryId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(patchCategorySchema, input);
  const cutoffIso = graceCutoffIso(now);

  const result = dbClient.transactionImmediate((tx) => {
    const existing = categoriesRepo.findFamilyCategory(tx, authContext.user.familyId, categoryId);
    if (!existing) {
      throw new NotFoundError('分类不存在');
    }
    if (existing.isPreset) {
      throw new ValidationError('预置分类不可修改');
    }

    const updated = categoriesRepo.updateCategoryDisabled(
      tx,
      authContext.user.familyId,
      categoryId,
      parsed.disabled,
    );
    if (!updated) {
      throw new NotFoundError('分类不存在');
    }
    const isUsed = categoriesRepo.isCategoryInUse(
      tx,
      authContext.user.familyId,
      categoryId,
      cutoffIso,
    );
    return { updated, isUsed };
  });

  return {
    category: serializeCategory(result.updated, result.isUsed),
  };
}

export function deleteCategory(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  categoryId: string,
  now: Date,
) {
  const cutoffIso = graceCutoffIso(now);

  dbClient.transactionImmediate((tx) => {
    const existing = categoriesRepo.findFamilyCategory(tx, authContext.user.familyId, categoryId);
    if (!existing) {
      throw new NotFoundError('分类不存在');
    }
    if (existing.isPreset) {
      throw new ValidationError('预置分类不可删除');
    }

    const inUse = categoriesRepo.isCategoryInUse(
      tx,
      authContext.user.familyId,
      categoryId,
      cutoffIso,
    );
    if (inUse) {
      throw new ValidationError('该分类已有记账记录，无法删除，可选择停用');
    }

    categoriesRepo.purgeExpiredDeletedTransactionsForCategory(
      tx,
      authContext.user.familyId,
      categoryId,
      cutoffIso,
    );
    categoriesRepo.deleteCategory(tx, authContext.user.familyId, categoryId);
  });

  return { ok: true };
}
