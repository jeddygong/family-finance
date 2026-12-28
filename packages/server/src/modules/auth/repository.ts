import type { GainColor } from '@family-finance/shared';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { DbExecutor } from '../../db/client';
import {
  actionTokens,
  categories,
  families,
  institutions,
  loginAttempts,
  sessions,
  userPreferences,
  users,
  type ActionTokenRow,
  type FamilyRow,
  type LoginAttemptRow,
  type UserRow,
} from '../../db/schema';

export function findPrimaryFamily(executor: DbExecutor): FamilyRow | undefined {
  return executor.select().from(families).limit(1).get();
}

export function findUserById(executor: DbExecutor, userId: string): UserRow | undefined {
  return executor.select().from(users).where(eq(users.id, userId)).limit(1).get();
}

export function findUserByEmail(executor: DbExecutor, email: string): UserRow | undefined {
  return executor.select().from(users).where(eq(users.email, email)).limit(1).get();
}

export function findUserByFamilyNickname(
  executor: DbExecutor,
  familyId: string,
  nickname: string,
  excludeUserId?: string,
): UserRow | undefined {
  const condition = excludeUserId
    ? and(eq(users.familyId, familyId), eq(users.nickname, nickname), ne(users.id, excludeUserId))
    : and(eq(users.familyId, familyId), eq(users.nickname, nickname));
  return executor.select().from(users).where(condition).limit(1).get();
}

export function insertFamily(
  executor: DbExecutor,
  values: typeof families.$inferInsert,
): FamilyRow {
  return executor.insert(families).values(values).returning().get();
}

export function insertCategories(
  executor: DbExecutor,
  values: Array<typeof categories.$inferInsert>,
): void {
  if (values.length === 0) return;
  executor.insert(categories).values(values).run();
}

export function insertInstitutions(
  executor: DbExecutor,
  values: Array<typeof institutions.$inferInsert>,
): void {
  if (values.length === 0) return;
  executor.insert(institutions).values(values).run();
}

export function insertUser(executor: DbExecutor, values: typeof users.$inferInsert): UserRow {
  return executor.insert(users).values(values).returning().get();
}

export function insertUserPreferences(
  executor: DbExecutor,
  userId: string,
): void {
  executor
    .insert(userPreferences)
    .values({
      userId,
      lastExpenseCategoryId: null,
      lastIncomeCategoryId: null,
      lastInstitutionId: null,
    })
    .onConflictDoNothing()
    .run();
}

export function upsertGainColor(executor: DbExecutor, userId: string, gainColor: GainColor) {
  return executor
    .insert(userPreferences)
    .values({ userId, gainColor })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: { gainColor },
    })
    .returning()
    .get();
}

export function insertSession(
  executor: DbExecutor,
  values: typeof sessions.$inferInsert,
): void {
  executor.insert(sessions).values(values).run();
}

export function deleteSessionById(executor: DbExecutor, sessionId: string): void {
  executor.delete(sessions).where(eq(sessions.id, sessionId)).run();
}

export function deleteAllSessionsForUser(executor: DbExecutor, userId: string): void {
  executor.delete(sessions).where(eq(sessions.userId, userId)).run();
}

export function deleteOtherSessionsForUser(
  executor: DbExecutor,
  userId: string,
  keepSessionId: string,
): void {
  executor
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)))
    .run();
}

export function findLoginAttempt(executor: DbExecutor, key: string): LoginAttemptRow | undefined {
  return executor.select().from(loginAttempts).where(eq(loginAttempts.key, key)).limit(1).get();
}

export function upsertLoginAttempt(
  executor: DbExecutor,
  values: typeof loginAttempts.$inferInsert,
): void {
  executor
    .insert(loginAttempts)
    .values(values)
    .onConflictDoUpdate({
      target: loginAttempts.key,
      set: {
        failCount: values.failCount,
        windowStartedAt: values.windowStartedAt,
        lockedUntil: values.lockedUntil,
        updatedAt: values.updatedAt,
      },
    })
    .run();
}

export function deleteLoginAttempt(executor: DbExecutor, key: string): void {
  executor.delete(loginAttempts).where(eq(loginAttempts.key, key)).run();
}

export function findValidActionToken(
  executor: DbExecutor,
  tokenHash: string,
  type: 'invite' | 'reset_password',
  nowIso: string,
): ActionTokenRow | undefined {
  return executor
    .select()
    .from(actionTokens)
    .where(
      and(
        eq(actionTokens.tokenHash, tokenHash),
        eq(actionTokens.type, type),
        isNull(actionTokens.usedAt),
        isNull(actionTokens.revokedAt),
        gt(actionTokens.expiresAt, nowIso),
      ),
    )
    .limit(1)
    .get();
}

export function consumeActionToken(
  executor: DbExecutor,
  tokenId: string,
  nowIso: string,
): number {
  const result = executor
    .update(actionTokens)
    .set({ usedAt: nowIso })
    .where(
      and(
        eq(actionTokens.id, tokenId),
        isNull(actionTokens.usedAt),
        isNull(actionTokens.revokedAt),
        gt(actionTokens.expiresAt, nowIso),
      ),
    )
    .run();
  return result.changes;
}

export function updateUserNickname(
  executor: DbExecutor,
  userId: string,
  nickname: string,
): UserRow | undefined {
  return executor
    .update(users)
    .set({ nickname })
    .where(eq(users.id, userId))
    .returning()
    .get();
}

export function updateUserPasswordHash(
  executor: DbExecutor,
  userId: string,
  passwordHash: string,
): void {
  executor.update(users).set({ passwordHash }).where(eq(users.id, userId)).run();
}
