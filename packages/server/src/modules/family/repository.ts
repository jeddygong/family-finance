import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import type { MemberRole } from '@family-finance/shared';
import type { DbExecutor } from '../../db/client';
import {
  actionTokens,
  families,
  sessions,
  users,
  type ActionTokenRow,
  type FamilyRow,
  type UserRow,
} from '../../db/schema';

export function listFamilyMembers(executor: DbExecutor, familyId: string): UserRow[] {
  return executor
    .select()
    .from(users)
    .where(eq(users.familyId, familyId))
    .orderBy(asc(users.createdAt), asc(users.id))
    .all();
}

export function findFamilyMember(
  executor: DbExecutor,
  familyId: string,
  memberId: string,
): UserRow | undefined {
  return executor
    .select()
    .from(users)
    .where(and(eq(users.familyId, familyId), eq(users.id, memberId)))
    .limit(1)
    .get();
}

export function countActiveAdmins(executor: DbExecutor, familyId: string): number {
  const row = executor
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(
      and(
        eq(users.familyId, familyId),
        eq(users.role, 'admin'),
        eq(users.status, 'active'),
      ),
    )
    .get();
  return row?.count ?? 0;
}

export function updateFamilyInfo(
  executor: DbExecutor,
  familyId: string,
  values: { name?: string; timezone?: string; updatedAt: string },
): FamilyRow | undefined {
  return executor
    .update(families)
    .set(values)
    .where(eq(families.id, familyId))
    .returning()
    .get();
}

export function listActiveInvites(
  executor: DbExecutor,
  familyId: string,
  nowIso: string,
): ActionTokenRow[] {
  return executor
    .select()
    .from(actionTokens)
    .where(
      and(
        eq(actionTokens.familyId, familyId),
        eq(actionTokens.type, 'invite'),
        isNull(actionTokens.usedAt),
        isNull(actionTokens.revokedAt),
        gt(actionTokens.expiresAt, nowIso),
      ),
    )
    .orderBy(desc(actionTokens.createdAt))
    .all();
}

export function insertActionToken(
  executor: DbExecutor,
  values: typeof actionTokens.$inferInsert,
): ActionTokenRow {
  return executor.insert(actionTokens).values(values).returning().get();
}

export function revokeInvite(
  executor: DbExecutor,
  familyId: string,
  inviteId: string,
  nowIso: string,
): number {
  const result = executor
    .update(actionTokens)
    .set({ revokedAt: nowIso })
    .where(
      and(
        eq(actionTokens.id, inviteId),
        eq(actionTokens.familyId, familyId),
        eq(actionTokens.type, 'invite'),
        isNull(actionTokens.usedAt),
        isNull(actionTokens.revokedAt),
      ),
    )
    .run();
  return result.changes;
}

export function revokeActivePasswordResetsForUser(
  executor: DbExecutor,
  familyId: string,
  targetUserId: string,
  nowIso: string,
): void {
  executor
    .update(actionTokens)
    .set({ revokedAt: nowIso })
    .where(
      and(
        eq(actionTokens.familyId, familyId),
        eq(actionTokens.type, 'reset_password'),
        eq(actionTokens.targetUserId, targetUserId),
        isNull(actionTokens.usedAt),
        isNull(actionTokens.revokedAt),
      ),
    )
    .run();
}

export function updateMemberRole(
  executor: DbExecutor,
  familyId: string,
  memberId: string,
  role: MemberRole,
): UserRow | undefined {
  return executor
    .update(users)
    .set({ role })
    .where(and(eq(users.familyId, familyId), eq(users.id, memberId)))
    .returning()
    .get();
}

export function markMemberRemoved(
  executor: DbExecutor,
  familyId: string,
  memberId: string,
  nowIso: string,
): UserRow | undefined {
  return executor
    .update(users)
    .set({ status: 'removed', removedAt: nowIso })
    .where(and(eq(users.familyId, familyId), eq(users.id, memberId)))
    .returning()
    .get();
}

export function deleteAllSessionsForUser(executor: DbExecutor, userId: string): void {
  executor.delete(sessions).where(eq(sessions.userId, userId)).run();
}
