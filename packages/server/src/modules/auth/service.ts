import { randomUUID } from 'node:crypto';
import {
  DEFAULT_TIMEZONE,
  INSTITUTION_PRESETS,
  MESSAGES,
  PRESET_CATEGORIES,
  familyInitInputSchema,
  gainColorSchema,
  inviteAcceptInputSchema,
  todayInTimeZone,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import { SESSION_MAX_AGE_SECONDS } from '../../app';
import type { DatabaseClient } from '../../db/client';
import {
  ConflictError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import type { AuthContext } from '../../security/auth-hook';
import { hashPassword, verifyPassword } from '../../security/password';
import { createTokenPair, hashToken } from '../../security/token';
import {
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  getFamilyOrThrow,
  getUserPreferences,
  isSqliteUniqueError,
  nicknameSchema,
  passwordSchema,
  serializeFamily,
  serializePreferences,
  serializeUser,
} from '../common';
import * as authRepo from './repository';

const rawLoginSchema = zod.object({
  email: zod.string().optional().default(''),
  password: zod.string().optional().default(''),
});

const resetPasswordConfirmSchema = zod.object({
  password: passwordSchema,
});

const updateProfileSchema = zod.object({
  nickname: nicknameSchema,
});

const updatePreferencesSchema = zod.object({ gainColor: gainColorSchema }).strict();

const changePasswordSchema = zod.object({
  currentPassword: zod.string().min(1, { message: '请输入原密码' }),
  newPassword: passwordSchema,
});

function createSessionInTx(
  tx: Parameters<Parameters<DatabaseClient['transactionImmediate']>[0]>[0],
  userId: string,
  now: Date,
): string {
  const pair = createTokenPair();
  const expiresAt = new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  authRepo.insertSession(tx, {
    id: randomUUID(),
    userId,
    tokenHash: pair.tokenHash,
    expiresAt,
    createdAt: now.toISOString(),
  });
  return pair.rawToken;
}

export function getBootstrap(
  dbClient: DatabaseClient,
  authContext: AuthContext | null,
  now: Date,
) {
  const family = authRepo.findPrimaryFamily(dbClient.db);
  if (!family) {
    return {
      initialized: false,
      user: null,
      family: null,
      preferences: null,
      today: todayInTimeZone(DEFAULT_TIMEZONE, now),
    };
  }

  const today = todayInTimeZone(family.timezone, now);
  if (!authContext) {
    return {
      initialized: true,
      user: null,
      family: null,
      preferences: null,
      today,
    };
  }

  const preferences = getUserPreferences(dbClient.db, authContext.user.id);
  return {
    initialized: true,
    user: serializeUser(authContext.user),
    family: serializeFamily(family),
    preferences,
    today,
  };
}

export async function setupFamily(
  dbClient: DatabaseClient,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(familyInitInputSchema, input);
  const passwordHash = await hashPassword(parsed.password);
  const nowIso = now.toISOString();

  try {
    return dbClient.transactionImmediate((tx) => {
      const existingFamily = authRepo.findPrimaryFamily(tx);
      if (existingFamily) {
        throw new ConflictError('家庭已完成初始化，请直接登录');
      }

      const familyId = randomUUID();
      const family = authRepo.insertFamily(tx, {
        id: familyId,
        singletonKey: 1,
        name: parsed.familyName,
        timezone: parsed.timezone,
        currency: parsed.currency,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      authRepo.insertCategories(
        tx,
        PRESET_CATEGORIES.map((item) => ({
          id: randomUUID(),
          familyId,
          type: item.type,
          name: item.name,
          isPreset: true,
          disabled: false,
          sort: item.sort,
        })),
      );

      authRepo.insertInstitutions(
        tx,
        INSTITUTION_PRESETS[parsed.institutionPreset].map((item) => ({
          id: randomUUID(),
          familyId,
          name: item.name,
          isPreset: true,
          sort: item.sort,
        })),
      );

      const user = authRepo.insertUser(tx, {
        id: randomUUID(),
        familyId,
        email: parsed.email,
        passwordHash,
        nickname: parsed.nickname,
        role: 'admin',
        status: 'active',
        createdAt: nowIso,
        removedAt: null,
      });

      if (parsed.gainColor) authRepo.upsertGainColor(tx, user.id, parsed.gainColor);
      else authRepo.insertUserPreferences(tx, user.id);
      const rawSessionToken = createSessionInTx(tx, user.id, now);
      const preferences = getUserPreferences(tx, user.id);

      return {
        rawSessionToken,
        body: {
          family: serializeFamily(family),
          user: serializeUser(user),
          preferences,
          today: todayInTimeZone(family.timezone, now),
        },
      };
    });
  } catch (error) {
    if (isSqliteUniqueError(error)) {
      throw new ConflictError('家庭已完成初始化，请直接登录');
    }
    throw error;
  }
}

function isKeyLocked(dbClient: DatabaseClient, key: string, nowIso: string): boolean {
  const row = authRepo.findLoginAttempt(dbClient.db, key);
  return Boolean(row?.lockedUntil && row.lockedUntil > nowIso);
}

function recordFailedLoginAttempt(
  dbClient: DatabaseClient,
  keys: string[],
  now: Date,
): boolean {
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  let triggeredLock = false;

  dbClient.transactionImmediate((tx) => {
    for (const key of keys) {
      const existing = authRepo.findLoginAttempt(tx, key);
      const windowExpired =
        !existing ||
        nowMs - Date.parse(existing.windowStartedAt) > LOGIN_WINDOW_MS ||
        (existing.lockedUntil !== null && existing.lockedUntil <= nowIso);

      const nextFailCount = windowExpired ? 1 : existing.failCount + 1;
      const nextWindowStartedAt = windowExpired ? nowIso : existing.windowStartedAt;
      const lockedUntil =
        nextFailCount >= LOGIN_MAX_FAILURES
          ? new Date(nowMs + LOGIN_LOCK_MS).toISOString()
          : null;

      if (lockedUntil) {
        triggeredLock = true;
      }

      authRepo.upsertLoginAttempt(tx, {
        key,
        failCount: nextFailCount,
        windowStartedAt: nextWindowStartedAt,
        lockedUntil,
        updatedAt: nowIso,
      });
    }
  });

  return triggeredLock;
}

export async function login(
  dbClient: DatabaseClient,
  input: unknown,
  clientIp: string,
  now: Date,
) {
  const parsed = rawLoginSchema.safeParse(input);
  const rawEmail = parsed.success ? parsed.data.email : '';
  const rawPassword = parsed.success ? parsed.data.password : '';
  const normalizedEmail = rawEmail.trim().toLowerCase();
  const nowIso = now.toISOString();

  const ipKey = `ip:${clientIp}`;
  const emailKey = normalizedEmail ? `email:${normalizedEmail}` : null;
  const attemptKeys = emailKey ? [ipKey, emailKey] : [ipKey];

  for (const key of attemptKeys) {
    if (isKeyLocked(dbClient, key, nowIso)) {
      throw new RateLimitError(MESSAGES.loginRateLimited);
    }
  }

  const user = normalizedEmail ? authRepo.findUserByEmail(dbClient.db, normalizedEmail) : undefined;
  let passwordOk = false;
  if (user && user.status === 'active' && rawPassword.length > 0) {
    passwordOk = await verifyPassword(user.passwordHash, rawPassword);
  }

  if (!user || user.status !== 'active' || !passwordOk) {
    const locked = recordFailedLoginAttempt(dbClient, attemptKeys, now);
    if (locked) {
      throw new RateLimitError(MESSAGES.loginRateLimited);
    }
    throw new UnauthorizedError(MESSAGES.invalidCredentials);
  }

  return dbClient.transactionImmediate((tx) => {
    const latestUser = authRepo.findUserById(tx, user.id);
    if (!latestUser || latestUser.status !== 'active') {
      throw new UnauthorizedError(MESSAGES.invalidCredentials);
    }

    for (const key of attemptKeys) {
      authRepo.deleteLoginAttempt(tx, key);
    }

    const family = getFamilyOrThrow(tx, latestUser.familyId);
    const rawSessionToken = createSessionInTx(tx, latestUser.id, now);
    const preferences = getUserPreferences(tx, latestUser.id);

    return {
      rawSessionToken,
      body: {
        user: serializeUser(latestUser),
        family: serializeFamily(family),
        preferences,
        today: todayInTimeZone(family.timezone, now),
      },
    };
  });
}

export function logout(dbClient: DatabaseClient, authContext: AuthContext | null): void {
  if (!authContext) return;
  authRepo.deleteSessionById(dbClient.db, authContext.sessionId);
}

export function validateInviteToken(dbClient: DatabaseClient, rawToken: string, now: Date) {
  const trimmed = rawToken.trim();
  if (trimmed.length < 16) {
    throw new NotFoundError(MESSAGES.inviteInvalid);
  }
  const tokenHash = hashToken(trimmed);
  const invite = authRepo.findValidActionToken(dbClient.db, tokenHash, 'invite', now.toISOString());
  if (!invite) {
    throw new NotFoundError(MESSAGES.inviteInvalid);
  }
  const family = getFamilyOrThrow(dbClient.db, invite.familyId);
  return {
    valid: true,
    familyName: family.name,
    expiresAt: invite.expiresAt,
  };
}

export async function acceptInvite(
  dbClient: DatabaseClient,
  rawToken: string,
  input: unknown,
  now: Date,
) {
  const payload =
    input && typeof input === 'object' && !Array.isArray(input)
      ? { ...(input as Record<string, unknown>), token: rawToken }
      : { token: rawToken };

  const parsed = parseOrThrow(inviteAcceptInputSchema, payload);
  const tokenHash = hashToken(parsed.token);
  const nowIso = now.toISOString();

  // Fail fast before expensive Argon2id hashing if the invite is already invalid
  const precheck = authRepo.findValidActionToken(dbClient.db, tokenHash, 'invite', nowIso);
  if (!precheck) {
    throw new NotFoundError(MESSAGES.inviteInvalid);
  }

  const passwordHash = await hashPassword(parsed.password);

  return dbClient.transactionImmediate((tx) => {
    const invite = authRepo.findValidActionToken(tx, tokenHash, 'invite', nowIso);
    if (!invite) {
      throw new NotFoundError(MESSAGES.inviteInvalid);
    }

    const emailExists = authRepo.findUserByEmail(tx, parsed.email);
    if (emailExists) {
      throw new ValidationError('该邮箱已被注册', [
        { field: 'email', message: '该邮箱已被注册' },
      ]);
    }

    const nicknameExists = authRepo.findUserByFamilyNickname(tx, invite.familyId, parsed.nickname);
    if (nicknameExists) {
      throw new ValidationError('家庭内已有相同昵称', [
        { field: 'nickname', message: '家庭内已有相同昵称' },
      ]);
    }

    const consumed = authRepo.consumeActionToken(tx, invite.id, nowIso);
    if (consumed !== 1) {
      throw new NotFoundError(MESSAGES.inviteInvalid);
    }

    const user = authRepo.insertUser(tx, {
      id: randomUUID(),
      familyId: invite.familyId,
      email: parsed.email,
      passwordHash,
      nickname: parsed.nickname,
      role: 'member',
      status: 'active',
      createdAt: nowIso,
      removedAt: null,
    });

    authRepo.insertUserPreferences(tx, user.id);
    const family = getFamilyOrThrow(tx, invite.familyId);
    const rawSessionToken = createSessionInTx(tx, user.id, now);
    const preferences = getUserPreferences(tx, user.id);

    return {
      rawSessionToken,
      body: {
        user: serializeUser(user),
        family: serializeFamily(family),
        preferences,
        today: todayInTimeZone(family.timezone, now),
      },
    };
  });
}

export function validatePasswordResetToken(dbClient: DatabaseClient, rawToken: string, now: Date) {
  const trimmed = rawToken.trim();
  if (trimmed.length < 16) {
    throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
  }
  const tokenHash = hashToken(trimmed);
  const resetToken = authRepo.findValidActionToken(
    dbClient.db,
    tokenHash,
    'reset_password',
    now.toISOString(),
  );
  if (!resetToken || !resetToken.targetUserId) {
    throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
  }
  const targetUser = authRepo.findUserById(dbClient.db, resetToken.targetUserId);
  if (!targetUser || targetUser.status !== 'active') {
    throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
  }
  return {
    valid: true,
    nickname: targetUser.nickname,
    email: targetUser.email,
    expiresAt: resetToken.expiresAt,
  };
}

export async function confirmPasswordReset(
  dbClient: DatabaseClient,
  rawToken: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(resetPasswordConfirmSchema, input);
  const trimmed = rawToken.trim();
  if (trimmed.length < 16) {
    throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
  }
  const tokenHash = hashToken(trimmed);
  const nowIso = now.toISOString();

  const precheck = authRepo.findValidActionToken(dbClient.db, tokenHash, 'reset_password', nowIso);
  if (!precheck || !precheck.targetUserId) {
    throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
  }

  const passwordHash = await hashPassword(parsed.password);

  dbClient.transactionImmediate((tx) => {
    const resetToken = authRepo.findValidActionToken(tx, tokenHash, 'reset_password', nowIso);
    if (!resetToken || !resetToken.targetUserId) {
      throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
    }

    const targetUser = authRepo.findUserById(tx, resetToken.targetUserId);
    if (!targetUser || targetUser.status !== 'active') {
      throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
    }

    const consumed = authRepo.consumeActionToken(tx, resetToken.id, nowIso);
    if (consumed !== 1) {
      throw new NotFoundError('重置密码链接已失效，请联系管理员重新生成');
    }

    authRepo.updateUserPasswordHash(tx, targetUser.id, passwordHash);
    authRepo.deleteAllSessionsForUser(tx, targetUser.id);
    authRepo.deleteLoginAttempt(tx, `email:${targetUser.email}`);
  });

  return { ok: true, message: '密码已重置，请重新登录' };
}

export function updateMyProfile(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
) {
  const parsed = parseOrThrow(updateProfileSchema, input);

  return dbClient.transactionImmediate((tx) => {
    const duplicated = authRepo.findUserByFamilyNickname(
      tx,
      authContext.user.familyId,
      parsed.nickname,
      authContext.user.id,
    );
    if (duplicated) {
      throw new ValidationError('家庭内已有相同昵称', [
        { field: 'nickname', message: '家庭内已有相同昵称' },
      ]);
    }

    const updated = authRepo.updateUserNickname(tx, authContext.user.id, parsed.nickname);
    if (!updated) {
      throw new NotFoundError('成员不存在');
    }

    return {
      user: serializeUser(updated),
    };
  });
}

export function updateMyPreferences(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
) {
  const { gainColor } = parseOrThrow(updatePreferencesSchema, input);
  const prefs = authRepo.upsertGainColor(dbClient.db, authContext.user.id, gainColor);
  return { preferences: serializePreferences(prefs) };
}

export async function changeMyPassword(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
) {
  const parsed = parseOrThrow(changePasswordSchema, input);

  const user = authRepo.findUserById(dbClient.db, authContext.user.id);
  if (!user || user.status !== 'active') {
    throw new UnauthorizedError('请先登录');
  }

  const verified = await verifyPassword(user.passwordHash, parsed.currentPassword);
  if (!verified) {
    throw new ValidationError('原密码不正确', [
      { field: 'currentPassword', message: '原密码不正确' },
    ]);
  }

  const nextHash = await hashPassword(parsed.newPassword);

  dbClient.transactionImmediate((tx) => {
    authRepo.updateUserPasswordHash(tx, user.id, nextHash);
    authRepo.deleteOtherSessionsForUser(tx, user.id, authContext.sessionId);
  });

  return { ok: true, message: '密码已更新' };
}
