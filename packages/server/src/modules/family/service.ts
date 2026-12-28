import { randomUUID } from 'node:crypto';
import {
  MAX_FAMILY_NAME_LENGTH,
  MIN_FAMILY_NAME_LENGTH,
  countChars,
  isValidTimeZone,
  todayInTimeZone,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import type { DatabaseClient } from '../../db/client';
import { NotFoundError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import type { AuthContext } from '../../security/auth-hook';
import { createTokenPair } from '../../security/token';
import {
  INVITE_TTL_MS,
  RESET_PASSWORD_TTL_MS,
  getFamilyOrThrow,
  getUserPreferences,
  hasControlChars,
  serializeFamily,
  serializeMember,
} from '../common';
import * as familyRepo from './repository';

const updateFamilySchema = zod
  .object({
    name: zod
      .string()
      .trim()
      .refine(
        (value) =>
          !hasControlChars(value) &&
          countChars(value) >= MIN_FAMILY_NAME_LENGTH &&
          countChars(value) <= MAX_FAMILY_NAME_LENGTH,
        { message: '家庭名称需为 1–20 个字' },
      )
      .optional(),
    timezone: zod
      .string()
      .trim()
      .refine((value) => isValidTimeZone(value), { message: '时区格式无效' })
      .optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.timezone !== undefined, {
    message: '请提供要修改的家庭名称或时区',
  });

const updateMemberRoleSchema = zod.object({
  role: zod.enum(['admin', 'member'], {
    errorMap: () => ({ message: '角色必须为 admin 或 member' }),
  }),
});

export function getFamilyOverview(dbClient: DatabaseClient, authContext: AuthContext) {
  const family = getFamilyOrThrow(dbClient.db, authContext.user.familyId);
  const members = familyRepo.listFamilyMembers(dbClient.db, family.id).map(serializeMember);
  const preferences = getUserPreferences(dbClient.db, authContext.user.id);
  return {
    family: serializeFamily(family),
    members,
    preferences,
  };
}

export function updateFamily(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(updateFamilySchema, input);
  const nowIso = now.toISOString();

  const updated = dbClient.transactionImmediate((tx) => {
    const existing = getFamilyOrThrow(tx, authContext.user.familyId);
    const next = familyRepo.updateFamilyInfo(tx, existing.id, {
      name: parsed.name ?? existing.name,
      timezone: parsed.timezone ?? existing.timezone,
      updatedAt: nowIso,
    });
    if (!next) {
      throw new NotFoundError('家庭信息不存在');
    }
    return next;
  });

  return {
    family: serializeFamily(updated),
    today: todayInTimeZone(updated.timezone, now),
  };
}

export function listInvites(dbClient: DatabaseClient, authContext: AuthContext, now: Date) {
  const items = familyRepo
    .listActiveInvites(dbClient.db, authContext.user.familyId, now.toISOString())
    .map((item) => ({
      id: item.id,
      expiresAt: item.expiresAt,
      createdBy: item.createdBy,
      createdAt: item.createdAt,
    }));
  return { items };
}

export function createInvite(dbClient: DatabaseClient, authContext: AuthContext, now: Date) {
  const pair = createTokenPair();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS).toISOString();

  const created = dbClient.transactionImmediate((tx) =>
    familyRepo.insertActionToken(tx, {
      id: randomUUID(),
      familyId: authContext.user.familyId,
      type: 'invite',
      targetUserId: null,
      tokenHash: pair.tokenHash,
      expiresAt,
      usedAt: null,
      revokedAt: null,
      createdBy: authContext.user.id,
      createdAt: nowIso,
    }),
  );

  return {
    id: created.id,
    token: pair.rawToken,
    expiresAt: created.expiresAt,
    createdAt: created.createdAt,
  };
}

export function revokeInvite(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  inviteId: string,
  now: Date,
) {
  const changed = dbClient.transactionImmediate((tx) =>
    familyRepo.revokeInvite(tx, authContext.user.familyId, inviteId, now.toISOString()),
  );
  if (changed === 0) {
    throw new NotFoundError('邀请记录不存在或已失效');
  }
  return { ok: true };
}

export function createMemberResetPasswordLink(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  memberId: string,
  now: Date,
) {
  const pair = createTokenPair();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + RESET_PASSWORD_TTL_MS).toISOString();

  const created = dbClient.transactionImmediate((tx) => {
    const member = familyRepo.findFamilyMember(tx, authContext.user.familyId, memberId);
    if (!member) {
      throw new NotFoundError('成员不存在');
    }
    if (member.status !== 'active') {
      throw new ValidationError('已移出成员无法生成重置密码链接');
    }

    familyRepo.revokeActivePasswordResetsForUser(tx, authContext.user.familyId, member.id, nowIso);

    return familyRepo.insertActionToken(tx, {
      id: randomUUID(),
      familyId: authContext.user.familyId,
      type: 'reset_password',
      targetUserId: member.id,
      tokenHash: pair.tokenHash,
      expiresAt,
      usedAt: null,
      revokedAt: null,
      createdBy: authContext.user.id,
      createdAt: nowIso,
    });
  });

  return {
    id: created.id,
    targetUserId: memberId,
    token: pair.rawToken,
    expiresAt: created.expiresAt,
    createdAt: created.createdAt,
  };
}

export function updateMemberRole(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  memberId: string,
  input: unknown,
) {
  const parsed = parseOrThrow(updateMemberRoleSchema, input);

  const updated = dbClient.transactionImmediate((tx) => {
    const member = familyRepo.findFamilyMember(tx, authContext.user.familyId, memberId);
    if (!member) {
      throw new NotFoundError('成员不存在');
    }
    if (member.status !== 'active') {
      throw new ValidationError('已移出成员不可修改角色');
    }

    if (member.role === 'admin' && parsed.role === 'member') {
      const adminCount = familyRepo.countActiveAdmins(tx, authContext.user.familyId);
      if (adminCount <= 1) {
        throw new ValidationError('至少需要保留一名在职管理员');
      }
    }

    const next = familyRepo.updateMemberRole(tx, authContext.user.familyId, member.id, parsed.role);
    if (!next) {
      throw new NotFoundError('成员不存在');
    }
    return next;
  });

  return {
    member: serializeMember(updated),
  };
}

export function removeMember(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  memberId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  const removed = dbClient.transactionImmediate((tx) => {
    const member = familyRepo.findFamilyMember(tx, authContext.user.familyId, memberId);
    if (!member) {
      throw new NotFoundError('成员不存在');
    }
    if (member.status === 'removed') {
      throw new ValidationError('该成员已被移出');
    }

    if (member.role === 'admin') {
      const adminCount = familyRepo.countActiveAdmins(tx, authContext.user.familyId);
      if (adminCount <= 1) {
        throw new ValidationError('至少需要保留一名在职管理员');
      }
    }

    const next = familyRepo.markMemberRemoved(tx, authContext.user.familyId, member.id, nowIso);
    if (!next) {
      throw new NotFoundError('成员不存在');
    }

    familyRepo.deleteAllSessionsForUser(tx, member.id);
    familyRepo.revokeActivePasswordResetsForUser(tx, authContext.user.familyId, member.id, nowIso);
    return next;
  });

  return {
    member: serializeMember(removed),
  };
}
