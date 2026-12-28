import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  DEFAULT_GAIN_COLOR,
  MAX_NICKNAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_NICKNAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  countChars,
  todayInTimeZone,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import { SESSION_MAX_AGE_SECONDS } from '../app';
import type { DbExecutor } from '../db/client';
import { families, userPreferences, type FamilyRow, type UserPreferencesRow, type UserRow } from '../db/schema';
import { NotFoundError } from '../http/errors';

export const RESTORE_GRACE_MS = 15_000;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;
export const LOGIN_WINDOW_MS = 10 * 60 * 1000;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;

export function hasControlChars(text: string): boolean {
  return /[\u0000-\u001F]/.test(text);
}

export const nicknameSchema = zod
  .string()
  .trim()
  .refine(
    (value) =>
      !hasControlChars(value) &&
      countChars(value) >= MIN_NICKNAME_LENGTH &&
      countChars(value) <= MAX_NICKNAME_LENGTH,
    { message: '昵称需为 1–12 个字' },
  );

export const passwordSchema = zod
  .string()
  .min(MIN_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' })
  .max(MAX_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' });

export function graceCutoffIso(now: Date): string {
  return new Date(now.getTime() - RESTORE_GRACE_MS).toISOString();
}

export function isWithinRestoreGrace(deletedAtIso: string, now: Date): boolean {
  const deletedMs = Date.parse(deletedAtIso);
  if (Number.isNaN(deletedMs)) return false;
  return now.getTime() - deletedMs <= RESTORE_GRACE_MS;
}

export function getFamilyOrThrow(executor: DbExecutor, familyId: string): FamilyRow {
  const family = executor
    .select()
    .from(families)
    .where(eq(families.id, familyId))
    .limit(1)
    .get();
  if (!family) {
    throw new NotFoundError('家庭信息不存在');
  }
  return family;
}

export function getFamilyToday(executor: DbExecutor, familyId: string, now: Date): {
  family: FamilyRow;
  today: string;
} {
  const family = getFamilyOrThrow(executor, familyId);
  return {
    family,
    today: todayInTimeZone(family.timezone, now),
  };
}

export function serializeFamily(family: FamilyRow) {
  return {
    id: family.id,
    name: family.name,
    timezone: family.timezone,
    currency: family.currency,
  };
}

export function serializeUser(user: Pick<UserRow, 'id' | 'email' | 'nickname' | 'role' | 'status'>) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
    status: user.status,
  };
}

export function serializeMember(
  user: Pick<UserRow, 'id' | 'email' | 'nickname' | 'role' | 'status' | 'createdAt' | 'removedAt'>,
) {
  return {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    removedAt: user.removedAt,
  };
}

export function serializePreferences(prefs: UserPreferencesRow | undefined) {
  return {
    gainColor: prefs?.gainColor ?? DEFAULT_GAIN_COLOR,
    lastExpenseCategoryId: prefs?.lastExpenseCategoryId ?? null,
    lastIncomeCategoryId: prefs?.lastIncomeCategoryId ?? null,
    lastInstitutionId: prefs?.lastInstitutionId ?? null,
  };
}

export function getUserPreferences(executor: DbExecutor, userId: string) {
  const prefs = executor
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1)
    .get();
  return serializePreferences(prefs);
}

export function setSessionCookie(
  app: FastifyInstance,
  reply: FastifyReply,
  rawToken: string,
): void {
  reply.setCookie(app.env.COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
    secure: app.env.COOKIE_SECURE,
  });
}

export function clearSessionCookie(app: FastifyInstance, reply: FastifyReply): void {
  reply.clearCookie(app.env.COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: app.env.COOKIE_SECURE,
  });
}

export function isSqliteUniqueError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String(error.code) : '';
  const message = 'message' in error ? String(error.message) : '';
  return (
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    message.includes('UNIQUE constraint failed')
  );
}
