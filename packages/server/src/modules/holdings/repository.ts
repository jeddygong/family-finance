import { and, asc, eq, getTableColumns, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { HoldingType } from '@family-finance/shared';
import type { DbExecutor } from '../../db/client';
import {
  holdingEvents,
  holdings,
  institutions,
  userPreferences,
  users,
  type HoldingEventRow,
  type HoldingRow,
  type InstitutionRow,
  type UserRow,
} from '../../db/schema';

export function listFamilyInstitutions(executor: DbExecutor, familyId: string): InstitutionRow[] {
  return executor
    .select()
    .from(institutions)
    .where(eq(institutions.familyId, familyId))
    .orderBy(asc(institutions.sort), asc(institutions.name))
    .all();
}

export function findFamilyInstitution(
  executor: DbExecutor,
  familyId: string,
  institutionId: string,
): InstitutionRow | undefined {
  return executor
    .select()
    .from(institutions)
    .where(and(eq(institutions.familyId, familyId), eq(institutions.id, institutionId)))
    .limit(1)
    .get();
}

export function findInstitutionByName(
  executor: DbExecutor,
  familyId: string,
  name: string,
  excludeId?: string,
): InstitutionRow | undefined {
  const condition = excludeId
    ? and(
        eq(institutions.familyId, familyId),
        eq(institutions.name, name),
        ne(institutions.id, excludeId),
      )
    : and(eq(institutions.familyId, familyId), eq(institutions.name, name));
  return executor.select().from(institutions).where(condition).limit(1).get();
}

export function getMaxInstitutionSort(executor: DbExecutor, familyId: string): number {
  const row = executor
    .select({ maxSort: sql<number>`coalesce(max(${institutions.sort}), 0)` })
    .from(institutions)
    .where(eq(institutions.familyId, familyId))
    .get();
  return row?.maxSort ?? 0;
}

export function getUsedInstitutionIds(
  executor: DbExecutor,
  familyId: string,
  cutoffIso: string,
): Set<string> {
  const rows = executor
    .selectDistinct({ institutionId: holdings.institutionId })
    .from(holdings)
    .where(
      and(
        eq(holdings.familyId, familyId),
        or(isNull(holdings.deletedAt), gte(holdings.deletedAt, cutoffIso)),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.institutionId));
}

export function isInstitutionInUse(
  executor: DbExecutor,
  familyId: string,
  institutionId: string,
  cutoffIso: string,
): boolean {
  const row = executor
    .select({ id: holdings.id })
    .from(holdings)
    .where(
      and(
        eq(holdings.familyId, familyId),
        eq(holdings.institutionId, institutionId),
        or(isNull(holdings.deletedAt), gte(holdings.deletedAt, cutoffIso)),
      ),
    )
    .limit(1)
    .get();
  return Boolean(row);
}

export function insertInstitution(
  executor: DbExecutor,
  values: typeof institutions.$inferInsert,
): InstitutionRow {
  return executor.insert(institutions).values(values).returning().get();
}

export function updateInstitutionName(
  executor: DbExecutor,
  familyId: string,
  institutionId: string,
  name: string,
): InstitutionRow | undefined {
  return executor
    .update(institutions)
    .set({ name })
    .where(and(eq(institutions.familyId, familyId), eq(institutions.id, institutionId)))
    .returning()
    .get();
}

export function purgeExpiredDeletedHoldingsForInstitution(
  executor: DbExecutor,
  familyId: string,
  institutionId: string,
  cutoffIso: string,
): void {
  executor
    .delete(holdings)
    .where(
      and(
        eq(holdings.familyId, familyId),
        eq(holdings.institutionId, institutionId),
        isNotNull(holdings.deletedAt),
        lt(holdings.deletedAt, cutoffIso),
      ),
    )
    .run();
}

export function deleteInstitution(
  executor: DbExecutor,
  familyId: string,
  institutionId: string,
): number {
  const result = executor
    .delete(institutions)
    .where(and(eq(institutions.familyId, familyId), eq(institutions.id, institutionId)))
    .run();
  return result.changes;
}

export function listFamilyUsers(executor: DbExecutor, familyId: string): UserRow[] {
  return executor.select().from(users).where(eq(users.familyId, familyId)).all();
}

export function listActiveFamilyHoldings(executor: DbExecutor, familyId: string): HoldingRow[] {
  return executor
    .select()
    .from(holdings)
    .where(and(eq(holdings.familyId, familyId), isNull(holdings.deletedAt)))
    .all();
}

export function findFamilyHolding(
  executor: DbExecutor,
  familyId: string,
  holdingId: string,
  includeDeleted = false,
): HoldingRow | undefined {
  const condition = includeDeleted
    ? and(eq(holdings.familyId, familyId), eq(holdings.id, holdingId))
    : and(eq(holdings.familyId, familyId), eq(holdings.id, holdingId), isNull(holdings.deletedAt));
  return executor.select().from(holdings).where(condition).limit(1).get();
}

export function insertHolding(
  executor: DbExecutor,
  values: typeof holdings.$inferInsert,
): HoldingRow {
  return executor.insert(holdings).values(values).returning().get();
}

export function updateHoldingWithOptimisticLock(
  executor: DbExecutor,
  options: {
    id: string;
    familyId: string;
    expectedVersion: number;
    name: string;
    institutionId: string;
    type: HoldingType;
    currency: HoldingRow['currency'];
    symbol: string;
    exchange: string;
    chinaWealthRegCode: string;
    salesCode: string;
    bankProvider: HoldingRow['bankProvider'];
    bankProduct: HoldingRow['bankProduct'];
    ownerUserId: string;
    defaultAccountId: string | null;
    firstBoughtOn: string;
    maturityOn: string | null;
    note: string;
    updatedBy: string;
    updatedAt: string;
  },
): HoldingRow | undefined {
  return executor
    .update(holdings)
    .set({
      name: options.name,
      institutionId: options.institutionId,
      type: options.type,
      currency: options.currency,
      symbol: options.symbol,
      exchange: options.exchange,
      chinaWealthRegCode: options.chinaWealthRegCode,
      salesCode: options.salesCode,
      bankProvider: options.bankProvider,
      bankProduct: options.bankProduct,
      ownerUserId: options.ownerUserId,
      defaultAccountId: options.defaultAccountId,
      firstBoughtOn: options.firstBoughtOn,
      maturityOn: options.maturityOn,
      note: options.note,
      updatedBy: options.updatedBy,
      updatedAt: options.updatedAt,
      version: sql`${holdings.version} + 1`,
    })
    .where(
      and(
        eq(holdings.id, options.id),
        eq(holdings.familyId, options.familyId),
        eq(holdings.version, options.expectedVersion),
        isNull(holdings.deletedAt),
      ),
    )
    .returning()
    .get();
}

// The holding version also guards batch valuation against changes to its event history.
export function touchHoldingHistory(
  executor: DbExecutor,
  holding: HoldingRow,
  actorId: string,
  nowIso: string,
  firstBoughtOn = holding.firstBoughtOn,
): HoldingRow | undefined {
  return executor
    .update(holdings)
    .set({
      firstBoughtOn,
      updatedBy: actorId,
      updatedAt: nowIso,
      version: sql`${holdings.version} + 1`,
    })
    .where(and(eq(holdings.familyId, holding.familyId), eq(holdings.id, holding.id)))
    .returning()
    .get();
}

export function softDeleteHolding(
  executor: DbExecutor,
  familyId: string,
  holdingId: string,
  actorId: string,
  nowIso: string,
): number {
  const result = executor
    .update(holdings)
    .set({
      deletedAt: nowIso,
      updatedBy: actorId,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(holdings.familyId, familyId),
        eq(holdings.id, holdingId),
        isNull(holdings.deletedAt),
      ),
    )
    .run();
  return result.changes;
}

export function restoreHolding(
  executor: DbExecutor,
  familyId: string,
  holdingId: string,
  actorId: string,
  nowIso: string,
): HoldingRow | undefined {
  return executor
    .update(holdings)
    .set({
      deletedAt: null,
      updatedBy: actorId,
      updatedAt: nowIso,
      version: sql`${holdings.version} + 1`,
    })
    .where(and(eq(holdings.familyId, familyId), eq(holdings.id, holdingId)))
    .returning()
    .get();
}

export function listActiveEventsForHoldings(
  executor: DbExecutor,
  holdingIds: string[],
): HoldingEventRow[] {
  if (holdingIds.length === 0) return [];
  return executor
    .select()
    .from(holdingEvents)
    .where(and(inArray(holdingEvents.holdingId, holdingIds), isNull(holdingEvents.deletedAt)))
    .all();
}

export function listActiveHoldingEvents(
  executor: DbExecutor,
  holdingId: string,
): HoldingEventRow[] {
  return executor
    .select()
    .from(holdingEvents)
    .where(and(eq(holdingEvents.holdingId, holdingId), isNull(holdingEvents.deletedAt)))
    .all();
}

export function findHoldingEventById(
  executor: DbExecutor,
  eventId: string,
): HoldingEventRow | undefined {
  return executor
    .select()
    .from(holdingEvents)
    .where(eq(holdingEvents.id, eventId))
    .limit(1)
    .get();
}

export function findHoldingEventForHolding(
  executor: DbExecutor,
  holdingId: string,
  eventId: string,
  includeDeleted = false,
): HoldingEventRow | undefined {
  const condition = includeDeleted
    ? and(eq(holdingEvents.holdingId, holdingId), eq(holdingEvents.id, eventId))
    : and(
        eq(holdingEvents.holdingId, holdingId),
        eq(holdingEvents.id, eventId),
        isNull(holdingEvents.deletedAt),
      );
  return executor.select().from(holdingEvents).where(condition).limit(1).get();
}

export function getMaxEventSeqForHolding(executor: DbExecutor, holdingId: string): number {
  const row = executor
    .select({ maxSeq: sql<number>`coalesce(max(${holdingEvents.seq}), 0)` })
    .from(holdingEvents)
    .where(eq(holdingEvents.holdingId, holdingId))
    .get();
  return row?.maxSeq ?? 0;
}

export function insertHoldingEvent(
  executor: DbExecutor,
  values: typeof holdingEvents.$inferInsert,
): HoldingEventRow {
  return executor.insert(holdingEvents).values(values).returning().get();
}

export function updateHoldingEventWithOptimisticLock(
  executor: DbExecutor,
  options: {
    id: string;
    holdingId: string;
    expectedVersion: number;
    occurredOn: string;
    amountCents: number;
    quantity: string | null;
    unitPrice: string | null;
    provider?: HoldingEventRow['provider'];
    previousQuoteDate?: string | null;
    accountId?: string | null;
    feeCents?: number;
    usdAmountCents?: number | null;
    usdFeeCents?: number | null;
    usdCnyRate?: string | null;
    reinvest?: boolean;
    updatedAt: string;
  },
): HoldingEventRow | undefined {
  return executor
    .update(holdingEvents)
    .set({
      occurredOn: options.occurredOn,
      amountCents: options.amountCents,
      accountId: options.accountId,
      feeCents: options.feeCents,
      usdAmountCents: options.usdAmountCents,
      usdFeeCents: options.usdFeeCents,
      usdCnyRate: options.usdCnyRate,
      reinvest: options.reinvest,
      quantity: options.quantity,
      unitPrice: options.unitPrice,
      ...(options.provider === undefined ? {} : { provider: options.provider }),
      previousQuoteDate: options.provider === null ? null : options.previousQuoteDate,
      updatedAt: options.updatedAt,
      version: sql`${holdingEvents.version} + 1`,
    })
    .where(
      and(
        eq(holdingEvents.id, options.id),
        eq(holdingEvents.holdingId, options.holdingId),
        eq(holdingEvents.version, options.expectedVersion),
        isNull(holdingEvents.deletedAt),
      ),
    )
    .returning()
    .get();
}

export function softDeleteHoldingEvent(
  executor: DbExecutor,
  holdingId: string,
  eventId: string,
  nowIso: string,
): number {
  const result = executor
    .update(holdingEvents)
    .set({
      deletedAt: nowIso,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(holdingEvents.holdingId, holdingId),
        eq(holdingEvents.id, eventId),
        isNull(holdingEvents.deletedAt),
      ),
    )
    .run();
  return result.changes;
}

export function restoreHoldingEvent(
  executor: DbExecutor,
  holdingId: string,
  eventId: string,
  amountCents: number,
  nowIso: string,
  usdAmountCents?: number | null,
): HoldingEventRow | undefined {
  return executor
    .update(holdingEvents)
    .set({
      deletedAt: null,
      amountCents,
      ...(usdAmountCents === undefined ? {} : { usdAmountCents }),
      updatedAt: nowIso,
      version: sql`${holdingEvents.version} + 1`,
    })
    .where(and(eq(holdingEvents.holdingId, holdingId), eq(holdingEvents.id, eventId)))
    .returning()
    .get();
}

export function upsertLastInstitutionPreference(
  executor: DbExecutor,
  userId: string,
  institutionId: string,
): void {
  executor
    .insert(userPreferences)
    .values({
      userId,
      lastExpenseCategoryId: null,
      lastIncomeCategoryId: null,
      lastInstitutionId: institutionId,
    })
    .onConflictDoUpdate({
      target: userPreferences.userId,
      set: { lastInstitutionId: institutionId },
    })
    .run();
}

export function familyHoldingHistories(db: DbExecutor, familyId: string, include?: (row: HoldingRow) => boolean) {
  const all = listActiveFamilyHoldings(db, familyId);
  return holdingHistories(db, include ? all.filter(include) : all);
}

export function accountHoldingHistories(db: DbExecutor, familyId: string, accountId?: string) {
  const linkedAccount = accountId === undefined
    ? isNotNull(holdings.defaultAccountId)
    : eq(holdings.defaultAccountId, accountId);
  const linked = db.select({ ...getTableColumns(holdings), institutionName: institutions.name })
    .from(holdings)
    .innerJoin(institutions, eq(institutions.id, holdings.institutionId))
    .where(and(eq(holdings.familyId, familyId), linkedAccount, isNull(holdings.deletedAt)))
    .orderBy(asc(holdings.name), asc(holdings.id))
    .all();
  return holdingHistories(db, linked);
}

function holdingHistories<T extends HoldingRow>(db: DbExecutor, activeHoldings: T[]) {
  const allEvents = listActiveEventsForHoldings(
    db,
    activeHoldings.map((item) => item.id),
  );
  const eventsByHoldingId = new Map<string, HoldingEventRow[]>();
  for (const event of allEvents) {
    const bucket = eventsByHoldingId.get(event.holdingId);
    if (bucket) {
      bucket.push(event);
    } else {
      eventsByHoldingId.set(event.holdingId, [event]);
    }
  }

  return activeHoldings.map((holding) => ({
    holding,
    events: eventsByHoldingId.get(holding.id) ?? [],
  }));
}
