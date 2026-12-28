import { randomUUID } from 'node:crypto';
import {
  MAX_HOLDING_NAME_LENGTH,
  MESSAGES,
  canMemberEditHolding,
  centsToDecimalString,
  computeHoldingReturns,
  computeHoldingSummary,
  countChars,
  getBackdatedBeforeValuationHint,
  holdingTypeSchema,
  institutionNameSchema,
  isIsoDate,
  normalizeAmountText,
  replayHoldingEvents,
  sortHoldingEventsNewestFirst,
  sumActiveHoldingsOverview,
  toCents,
  validateDeleteHoldingEvent,
  validateEditHoldingEvent,
  validateHoldingDraft,
  validateNewHoldingEvent,
  validateNote,
  validateResultingEventSequence,
  type CurrencyCode,
  type FieldError,
  type HoldingComputedSummary,
  type HoldingEventDraft,
  type HoldingEventRecord,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import type { HoldingEventRow, HoldingRow, InstitutionRow, UserRow } from '../../db/schema';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../http/errors';
import { parseOrThrow, throwIfFieldErrors } from '../../http/parse';
import type { AuthContext, AuthenticatedUser } from '../../security/auth-hook';
import {
  getFamilyToday,
  graceCutoffIso,
  hasControlChars,
  isWithinRestoreGrace,
} from '../common';
import * as holdingsRepo from './repository';
import { statusReader } from '../market/settings';

const amountInputSchema = zod.union([zod.string(), zod.number()]).transform((value) =>
  typeof value === 'number' ? String(value) : value,
);

const institutionBodySchema = zod.object({
  name: institutionNameSchema,
});

const validInstrumentField = (value: string) => !hasControlChars(value) && countChars(value) <= 32;
const symbolSchema = zod.string().trim().refine(validInstrumentField, MESSAGES.invalidSymbol);
const exchangeSchema = zod.string().trim().refine(validInstrumentField, MESSAGES.invalidExchange);

// Keep fractional units and NAV as exact decimal text until conversion to money.
const decimalInputSchema = zod.string().trim().max(64).nullable()
  .transform((value) => value || null).optional();

const createHoldingSchema = zod.object({
  name: zod.string().optional().default(''),
  symbol: symbolSchema.default(''),
  exchange: exchangeSchema.default(''),
  institutionId: zod.string().trim().optional().default(''),
  type: holdingTypeSchema.optional().default('demand'),
  ownerUserId: zod.string().trim().optional(),
  initialAmount: amountInputSchema.optional().default(''),
  initialQuantity: decimalInputSchema,
  initialUnitPrice: decimalInputSchema,
  firstBoughtOn: zod.string().trim().optional(),
  maturityOn: zod.string().trim().nullable().optional(),
  initialValuation: amountInputSchema.nullable().optional(),
  note: zod.string().optional().default(''),
});

const updateHoldingSchema = zod.object({
  version: zod
    .number({ required_error: '缺少记录版本号' })
    .int()
    .min(1, { message: '版本号无效' }),
  name: zod.string().optional(),
  symbol: symbolSchema.optional(),
  exchange: exchangeSchema.optional(),
  institutionId: zod.string().trim().optional(),
  type: holdingTypeSchema.optional(),
  ownerUserId: zod.string().trim().optional(),
  maturityOn: zod.string().trim().nullable().optional(),
  note: zod.string().optional(),
});

const createHoldingEventSchema = zod.object({
  id: zod.string().uuid({ message: '变动编号格式不正确' }).optional(),
  type: zod.enum(['buy_more', 'redeem_part', 'redeem_all', 'valuation', 'dividend'], {
    errorMap: () => ({ message: '变动类型无效' }),
  }),
  occurredOn: zod.string().trim().optional(),
  amount: amountInputSchema.optional().default(''),
  quantity: decimalInputSchema,
  unitPrice: decimalInputSchema,
});

const updateHoldingEventSchema = zod.object({
  version: zod
    .number({ required_error: '缺少记录版本号' })
    .int()
    .min(1, { message: '版本号无效' }),
  occurredOn: zod.string().trim().optional(),
  amount: amountInputSchema.optional(),
  quantity: decimalInputSchema,
  unitPrice: decimalInputSchema,
});

const batchValuationsSchema = zod.object({
  occurredOn: zod.string().trim(),
  items: zod.array(zod.object({
    holdingId: zod.string().trim().min(1),
    version: zod.number().int().positive(),
    amount: amountInputSchema.optional().default(''),
    unitPrice: decimalInputSchema,
  }).strict()).min(1).max(100),
}).strict();

function serializeInstitution(row: InstitutionRow, inUse: boolean) {
  return {
    id: row.id,
    name: row.name,
    isPreset: row.isPreset,
    sort: row.sort,
    inUse,
  };
}

function buildLookupContext(executor: DbExecutor, familyId: string) {
  const familyInstitutions = holdingsRepo.listFamilyInstitutions(executor, familyId);
  const familyUsers = holdingsRepo.listFamilyUsers(executor, familyId);
  const institutionsById = new Map(familyInstitutions.map((item) => [item.id, item]));
  const usersById = new Map(familyUsers.map((item) => [item.id, item]));
  return { familyInstitutions, familyUsers, institutionsById, usersById };
}

function enrichHolding(
  holding: HoldingRow,
  summary: HoldingComputedSummary,
  institutionsById: ReadonlyMap<string, InstitutionRow>,
  usersById: ReadonlyMap<string, UserRow>,
  actor: AuthenticatedUser,
) {
  const institution = institutionsById.get(holding.institutionId);
  const owner = usersById.get(holding.ownerUserId);
  return {
    id: holding.id,
    name: holding.name,
    symbol: holding.symbol,
    exchange: holding.exchange,
    institutionId: holding.institutionId,
    institutionName: institution?.name ?? '未知机构',
    type: holding.type,
    ownerUserId: holding.ownerUserId,
    ownerNickname: owner?.nickname ?? '未知成员',
    ownerStatus: owner?.status ?? 'removed',
    firstBoughtOn: holding.firstBoughtOn,
    maturityOn: holding.maturityOn,
    note: holding.note,
    createdBy: holding.createdBy,
    updatedBy: holding.updatedBy,
    version: holding.version,
    createdAt: holding.createdAt,
    updatedAt: holding.updatedAt,
    canEdit: canMemberEditHolding({
      actorUserId: actor.id,
      actorRole: actor.role,
      holding,
    }),
    summary,
  };
}

function enrichHoldingEvent(
  event: HoldingEventRecord,
  holding: HoldingRow,
  usersById: ReadonlyMap<string, UserRow>,
  actor: AuthenticatedUser,
) {
  const creator = usersById.get(event.createdBy);
  return {
    id: event.id,
    holdingId: event.holdingId,
    type: event.type,
    amountCents: event.amountCents,
    quantity: event.quantity ?? null,
    unitPrice: event.unitPrice ?? null,
    provider: event.provider ?? null,
    occurredOn: event.occurredOn,
    seq: event.seq,
    createdBy: event.createdBy,
    createdByNickname: creator?.nickname ?? '未知成员',
    createdByStatus: creator?.status ?? 'removed',
    version: event.version,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    canEdit: canMemberEditHolding({
      actorUserId: actor.id,
      actorRole: actor.role,
      holding,
    }),
  };
}

function assertCanEditHolding(actor: AuthenticatedUser, holding: HoldingRow): void {
  if (
    !canMemberEditHolding({
      actorUserId: actor.id,
      actorRole: actor.role,
      holding,
    })
  ) {
    throw new ForbiddenError('无权修改或删除该理财记录');
  }
}

export function listInstitutions(dbClient: DatabaseClient, authContext: AuthContext, now: Date) {
  const cutoffIso = graceCutoffIso(now);
  const rows = holdingsRepo.listFamilyInstitutions(dbClient.db, authContext.user.familyId);
  const usedIds = holdingsRepo.getUsedInstitutionIds(
    dbClient.db,
    authContext.user.familyId,
    cutoffIso,
  );
  return {
    items: rows.map((row) => serializeInstitution(row, usedIds.has(row.id))),
  };
}

export function createInstitution(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
) {
  const parsed = parseOrThrow(institutionBodySchema, input);

  const created = dbClient.transactionImmediate((tx) => {
    const duplicated = holdingsRepo.findInstitutionByName(
      tx,
      authContext.user.familyId,
      parsed.name,
    );
    if (duplicated) {
      throw new ValidationError('这个理财机构已经存在', [
        { field: 'name', message: '这个理财机构已经存在' },
      ]);
    }
    const maxSort = holdingsRepo.getMaxInstitutionSort(tx, authContext.user.familyId);
    return holdingsRepo.insertInstitution(tx, {
      id: randomUUID(),
      familyId: authContext.user.familyId,
      name: parsed.name,
      isPreset: false,
      sort: maxSort + 1,
    });
  });

  return {
    institution: serializeInstitution(created, false),
  };
}

export function updateInstitution(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  institutionId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(institutionBodySchema, input);
  const cutoffIso = graceCutoffIso(now);

  const result = dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyInstitution(
      tx,
      authContext.user.familyId,
      institutionId,
    );
    if (!existing) {
      throw new NotFoundError('理财机构不存在');
    }

    const duplicated = holdingsRepo.findInstitutionByName(
      tx,
      authContext.user.familyId,
      parsed.name,
      institutionId,
    );
    if (duplicated) {
      throw new ValidationError('这个理财机构已经存在', [
        { field: 'name', message: '这个理财机构已经存在' },
      ]);
    }

    const updated = holdingsRepo.updateInstitutionName(
      tx,
      authContext.user.familyId,
      institutionId,
      parsed.name,
    );
    if (!updated) {
      throw new NotFoundError('理财机构不存在');
    }
    const inUse = holdingsRepo.isInstitutionInUse(
      tx,
      authContext.user.familyId,
      institutionId,
      cutoffIso,
    );
    return { updated, inUse };
  });

  return {
    institution: serializeInstitution(result.updated, result.inUse),
  };
}

export function deleteInstitution(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  institutionId: string,
  now: Date,
) {
  const cutoffIso = graceCutoffIso(now);

  dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyInstitution(
      tx,
      authContext.user.familyId,
      institutionId,
    );
    if (!existing) {
      throw new NotFoundError('理财机构不存在');
    }

    const inUse = holdingsRepo.isInstitutionInUse(
      tx,
      authContext.user.familyId,
      institutionId,
      cutoffIso,
    );
    if (inUse) {
      throw new ValidationError('该机构下还有理财产品，不能删除');
    }

    holdingsRepo.purgeExpiredDeletedHoldingsForInstitution(
      tx,
      authContext.user.familyId,
      institutionId,
      cutoffIso,
    );
    holdingsRepo.deleteInstitution(tx, authContext.user.familyId, institutionId);
  });

  return { ok: true };
}

export function familyHoldingHistories(db: DbExecutor, familyId: string, include?: (row: HoldingRow) => boolean) {
  const all = holdingsRepo.listActiveFamilyHoldings(db, familyId);
  const activeHoldings = include ? all.filter(include) : all;
  const allEvents = holdingsRepo.listActiveEventsForHoldings(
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

export function getHoldingsPerformance(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  now: Date,
) {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const items = familyHoldingHistories(dbClient.db, family.id).map(({ holding, events }) => ({
    holdingId: holding.id,
    points: computeHoldingReturns(events, family.currency),
  }));
  return { today, items };
}

export function listHoldingsOverview(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  now: Date,
) {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const { familyInstitutions, institutionsById, usersById } = buildLookupContext(
    dbClient.db,
    family.id,
  );

  const histories = familyHoldingHistories(dbClient.db, family.id);
  const readMarket = statusReader(dbClient.db, family);
  const enrichedAll = histories.map(({ holding, events }) => {
    const summary = computeHoldingSummary(holding, events, today, family.currency);
    return {
      ...enrichHolding(holding, summary, institutionsById, usersById, authContext.user),
      market: readMarket(holding, summary),
    };
  });

  const totals = sumActiveHoldingsOverview(enrichedAll.map((item) => item.summary));

  const activeItems = enrichedAll.filter((item) => item.summary.status === 'active');
  const settledItems = enrichedAll
    .filter((item) => item.summary.status === 'settled')
    .sort((left, right) => {
      const leftDate = left.summary.settledOn ?? '';
      const rightDate = right.summary.settledOn ?? '';
      if (leftDate !== rightDate) return leftDate < rightDate ? 1 : -1;
      return left.updatedAt < right.updatedAt ? 1 : -1;
    });

  const maturingOrOverdue = activeItems
    .filter((item) => item.summary.isMaturingSoonOrOverdue)
    .slice()
    .sort((left, right) => {
      const leftMaturity = left.maturityOn ?? '9999-12-31';
      const rightMaturity = right.maturityOn ?? '9999-12-31';
      if (leftMaturity !== rightMaturity) return leftMaturity < rightMaturity ? -1 : 1;
      return left.name.localeCompare(right.name, 'zh-CN');
    });

  const staleValuation = activeItems
    .filter((item) => item.summary.isValuationStale)
    .slice()
    .sort(
      (left, right) =>
        right.summary.daysSinceValuationUpdate - left.summary.daysSinceValuationUpdate ||
        left.name.localeCompare(right.name, 'zh-CN'),
    );

  const itemsByInstitutionId = new Map<string, typeof activeItems>();
  for (const item of activeItems) {
    const bucket = itemsByInstitutionId.get(item.institutionId);
    if (bucket) {
      bucket.push(item);
    } else {
      itemsByInstitutionId.set(item.institutionId, [item]);
    }
  }

  const groups = familyInstitutions
    .filter((institution) => itemsByInstitutionId.has(institution.id))
    .map((institution) => {
      const items = (itemsByInstitutionId.get(institution.id) ?? []).slice().sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
        return a.name.localeCompare(b.name, 'zh-CN');
      });
      const subtotalMarketCents = items.reduce(
        (sum, item) => sum + item.summary.currentMarketCents,
        0,
      );
      const subtotalGainCents = items.reduce(
        (sum, item) => sum + item.summary.cumulativeGainCents,
        0,
      );
      return {
        institutionId: institution.id,
        institutionName: institution.name,
        subtotalMarketCents,
        subtotalGainCents,
        items,
      };
    });

  return {
    today,
    totals,
    attention: {
      maturingOrOverdue,
      staleValuation,
    },
    groups,
    settled: settledItems,
  };
}

export function getHoldingDetail(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  now: Date,
) {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const holding = holdingsRepo.findFamilyHolding(
    dbClient.db,
    authContext.user.familyId,
    holdingId,
  );
  if (!holding) {
    throw new NotFoundError('理财产品不存在');
  }

  const { institutionsById, usersById } = buildLookupContext(
    dbClient.db,
    authContext.user.familyId,
  );
  const activeEvents = holdingsRepo.listActiveHoldingEvents(dbClient.db, holding.id);
  const summary = computeHoldingSummary(holding, activeEvents, today, family.currency);
  const orderedEvents = sortHoldingEventsNewestFirst(activeEvents).map((event) =>
    enrichHoldingEvent(event, holding, usersById, authContext.user),
  );

  return {
    today,
    holding: {
      ...enrichHolding(holding, summary, institutionsById, usersById, authContext.user),
      market: statusReader(dbClient.db, family)(holding, summary),
    },
    summary,
    events: orderedEvents,
  };
}

export function createHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(createHoldingSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { familyInstitutions, familyUsers, institutionsById, usersById } = buildLookupContext(
      tx,
      authContext.user.familyId,
    );

    const institutionIds = new Set(familyInstitutions.map((item) => item.id));
    const activeMemberIds = new Set(
      familyUsers.filter((user) => user.status === 'active').map((user) => user.id),
    );

    const draft = {
      name: parsed.name,
      symbol: parsed.symbol,
      exchange: parsed.exchange,
      institutionId: parsed.institutionId,
      type: parsed.type,
      ownerUserId:
        parsed.ownerUserId && parsed.ownerUserId.length > 0
          ? parsed.ownerUserId
          : authContext.user.id,
      initialAmount: parsed.initialAmount,
      initialQuantity: parsed.initialQuantity ?? '',
      initialUnitPrice: parsed.initialUnitPrice ?? '',
      firstBoughtOn:
        parsed.firstBoughtOn && parsed.firstBoughtOn.length > 0 ? parsed.firstBoughtOn : today,
      maturityOn: parsed.maturityOn ?? '',
      initialValuation: parsed.initialValuation ?? '',
      note: parsed.note,
    };

    const errors = validateHoldingDraft(draft, {
      today,
      currency: family.currency,
      institutionIds,
      memberIds: activeMemberIds,
    });
    throwIfFieldErrors(errors);

    const holdingId = randomUUID();
    const createdHolding = holdingsRepo.insertHolding(tx, {
      id: holdingId,
      familyId: authContext.user.familyId,
      name: draft.name.trim(),
      symbol: draft.symbol,
      exchange: draft.exchange,
      institutionId: draft.institutionId,
      type: draft.type,
      ownerUserId: draft.ownerUserId,
      firstBoughtOn: draft.firstBoughtOn,
      maturityOn: draft.type === 'fixed' ? draft.maturityOn : null,
      note: draft.note.trim(),
      createdBy: authContext.user.id,
      updatedBy: authContext.user.id,
      version: 1,
      deletedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const createdEvents: HoldingEventRow[] = [];
    createdEvents.push(
      holdingsRepo.insertHoldingEvent(tx, {
        id: randomUUID(),
        holdingId,
        type: 'buy_initial',
        quantity: parsed.initialQuantity,
        amountCents: toCents(normalizeAmountText(draft.initialAmount)),
        occurredOn: draft.firstBoughtOn,
        seq: 1,
        createdBy: authContext.user.id,
        version: 1,
        deletedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    );

    if (draft.initialValuation.trim() || draft.initialUnitPrice) {
      createdEvents.push(
        appendHoldingEvent(tx, {
          holding: createdHolding,
          activeEvents: createdEvents,
          draft: {
            type: 'valuation',
            amount: draft.initialValuation,
            unitPrice: draft.initialUnitPrice || null,
            occurredOn: today,
          },
          currency: family.currency,
          today,
          actorId: authContext.user.id,
          nowIso,
          initial: true,
        }),
      );
    }

    holdingsRepo.upsertLastInstitutionPreference(tx, authContext.user.id, draft.institutionId);

    const summary = computeHoldingSummary(createdHolding, createdEvents, today, family.currency);
    const orderedEvents = sortHoldingEventsNewestFirst(createdEvents).map((event) =>
      enrichHoldingEvent(event, createdHolding, usersById, authContext.user),
    );

    return {
      holding: enrichHolding(
        createdHolding,
        summary,
        institutionsById,
        usersById,
        authContext.user,
      ),
      summary,
      events: orderedEvents,
    };
  });
}

export function updateHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(updateHoldingSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!existing) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, existing);

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { familyInstitutions, familyUsers, institutionsById, usersById } = buildLookupContext(
      tx,
      authContext.user.familyId,
    );

    const nextName = (parsed.name !== undefined ? parsed.name : existing.name).trim();
    const nextInstitutionId = parsed.institutionId ?? existing.institutionId;
    const nextType = parsed.type ?? existing.type;
    const nextOwnerUserId = parsed.ownerUserId ?? existing.ownerUserId;
    const rawMaturity =
      parsed.maturityOn !== undefined ? (parsed.maturityOn ?? '') : (existing.maturityOn ?? '');
    const nextNote = (parsed.note !== undefined ? parsed.note : existing.note).trim();

    const errors: FieldError[] = [];
    if (!nextName) {
      errors.push({ field: 'name', message: MESSAGES.holdingNameRequired });
    } else if (hasControlChars(nextName) || countChars(nextName) > MAX_HOLDING_NAME_LENGTH) {
      errors.push({ field: 'name', message: MESSAGES.holdingNameMax });
    }

    if (!familyInstitutions.some((inst) => inst.id === nextInstitutionId)) {
      errors.push({ field: 'institution', message: '请选择理财机构' });
    }

    const ownerUser = familyUsers.find((user) => user.id === nextOwnerUserId);
    const ownerAllowed =
      Boolean(ownerUser) &&
      (ownerUser?.status === 'active' || ownerUser?.id === existing.ownerUserId);
    if (!ownerAllowed) {
      errors.push({ field: 'owner', message: '请选择持有人' });
    }

    if (nextType === 'fixed') {
      if (!rawMaturity.trim()) {
        errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityRequired });
      } else if (!isIsoDate(rawMaturity) || rawMaturity <= existing.firstBoughtOn) {
        errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityOrder });
      }
    }

    const noteError = validateNote(nextNote);
    if (noteError) {
      errors.push({ field: 'note', message: noteError });
    }

    throwIfFieldErrors(errors);

    const updated = holdingsRepo.updateHoldingWithOptimisticLock(tx, {
      id: existing.id,
      familyId: authContext.user.familyId,
      expectedVersion: parsed.version,
      name: nextName,
      symbol: parsed.symbol ?? existing.symbol,
      exchange: parsed.exchange ?? existing.exchange,
      institutionId: nextInstitutionId,
      type: nextType,
      ownerUserId: nextOwnerUserId,
      maturityOn: nextType === 'fixed' ? rawMaturity : null,
      note: nextNote,
      updatedBy: authContext.user.id,
      updatedAt: nowIso,
    });

    if (!updated) {
      throw new ConflictError(MESSAGES.versionConflict);
    }

    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, updated.id);
    const summary = computeHoldingSummary(updated, activeEvents, today, family.currency);

    return {
      holding: enrichHolding(updated, summary, institutionsById, usersById, authContext.user),
      summary,
    };
  });
}

export function deleteHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!existing) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, existing);

    const changed = holdingsRepo.softDeleteHolding(
      tx,
      authContext.user.familyId,
      existing.id,
      authContext.user.id,
      nowIso,
    );
    if (changed === 0) {
      throw new NotFoundError('理财产品不存在');
    }
  });

  return { ok: true, id: holdingId, deletedAt: nowIso };
}

export function restoreHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyHolding(
      tx,
      authContext.user.familyId,
      holdingId,
      true,
    );
    if (!existing) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, existing);

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { institutionsById, usersById } = buildLookupContext(tx, authContext.user.familyId);

    let target = existing;
    if (existing.deletedAt !== null) {
      if (!isWithinRestoreGrace(existing.deletedAt, now)) {
        throw new ValidationError('已超过撤销时限，无法恢复');
      }
      const restored = holdingsRepo.restoreHolding(
        tx,
        authContext.user.familyId,
        existing.id,
        authContext.user.id,
        nowIso,
      );
      if (!restored) {
        throw new NotFoundError('理财产品不存在');
      }
      target = restored;
    }

    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, target.id);
    const summary = computeHoldingSummary(target, activeEvents, today, family.currency);
    const orderedEvents = sortHoldingEventsNewestFirst(activeEvents).map((event) =>
      enrichHoldingEvent(event, target, usersById, authContext.user),
    );

    return {
      holding: enrichHolding(target, summary, institutionsById, usersById, authContext.user),
      summary,
      events: orderedEvents,
    };
  });
}

// Keep downstream per-unit valuations in sync with backdated buys, redemptions,
// edits and undo. The pending row is written once by the caller in the same transaction.
function repriceHistory(
  tx: DbExecutor,
  events: HoldingEventRow[],
  currency: CurrencyCode,
  nowIso: string,
  pendingId?: string,
) {
  const result = replayHoldingEvents(events, currency);
  throwIfFieldErrors(result.errors);
  const amounts = new Map(result.events.map((event) => [event.id, event.amountCents]));
  for (const row of events) {
    if (!row.unitPrice || row.id === pendingId) continue;
    const amountCents = amounts.get(row.id)!;
    if (amountCents === row.amountCents) continue;
    const updated = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
      id: row.id,
      holdingId: row.holdingId,
      expectedVersion: row.version,
      occurredOn: row.occurredOn,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      amountCents,
      updatedAt: nowIso,
    });
    if (!updated) throw new ConflictError();
  }
  return amounts;
}

export function appendHoldingEvent(
  tx: DbExecutor,
  options: {
    id?: string;
    holding: HoldingRow;
    activeEvents: HoldingEventRow[];
    draft: HoldingEventDraft;
    currency: CurrencyCode;
    today: string;
    actorId: string;
    nowIso: string;
    initial?: boolean;
    provider?: HoldingEventRow['provider'];
  },
) {
  const { holding, activeEvents, draft, currency, today, actorId, nowIso } = options;
  throwIfFieldErrors(validateNewHoldingEvent({
    holding,
    currency,
    existingEvents: activeEvents,
    draft,
    today,
  }));
  const event: HoldingEventRow = {
    id: options.id ?? randomUUID(),
    holdingId: holding.id,
    type: draft.type,
    amountCents: draft.unitPrice ? 0 : toCents(normalizeAmountText(draft.amount)),
    quantity: draft.quantity ?? null,
    unitPrice: draft.unitPrice ?? null,
    provider: options.provider ?? null,
    occurredOn: draft.occurredOn,
    seq: holdingsRepo.getMaxEventSeqForHolding(tx, holding.id) + 1,
    createdBy: actorId,
    version: 1,
    deletedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const amounts = repriceHistory(tx, [...activeEvents, event], currency, nowIso, event.id);
  event.amountCents = amounts.get(event.id)!;
  const created = holdingsRepo.insertHoldingEvent(tx, event);
  if (!options.initial) {
    holdingsRepo.touchHoldingHistory(tx, holding, actorId, nowIso);
  }
  return created;
}

export function createBatchValuations(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
  now: Date,
) {
  const { occurredOn, items } = parseOrThrow(batchValuationsSchema, input);
  if (new Set(items.map((item) => item.holdingId)).size !== items.length) {
    throw new ValidationError('批量估值中不允许重复的持仓');
  }
  const nowIso = now.toISOString();
  return dbClient.transactionImmediate((tx) => {
    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    for (const [index, item] of items.entries()) {
      const holding = holdingsRepo.findFamilyHolding(tx, family.id, item.holdingId);
      if (!holding) throw new NotFoundError('理财产品不存在');
      assertCanEditHolding(authContext.user, holding);
      if (holding.version !== item.version) throw new ConflictError();
      try {
        appendHoldingEvent(tx, {
          holding,
          activeEvents: holdingsRepo.listActiveHoldingEvents(tx, holding.id),
          draft: { type: 'valuation', occurredOn, amount: item.amount, unitPrice: item.unitPrice },
          currency: family.currency,
          today,
          actorId: authContext.user.id,
          nowIso,
        });
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        throw new ValidationError(error.message, error.fieldErrors?.map(({ field, message }) => ({
          field: `items.${index}.${field}`,
          message,
        })));
      }
    }
    return { updatedCount: items.length };
  });
}

export function createHoldingEvent(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(createHoldingEventSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const holding = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!holding) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, holding);

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { usersById } = buildLookupContext(tx, authContext.user.familyId);

    if (parsed.id) {
      const existingEvent = holdingsRepo.findHoldingEventById(tx, parsed.id);
      if (existingEvent) {
        if (
          existingEvent.holdingId === holding.id &&
          existingEvent.createdBy === authContext.user.id &&
          existingEvent.deletedAt === null
        ) {
          const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
          const summary = computeHoldingSummary(holding, activeEvents, today, family.currency);
          const hint = getBackdatedBeforeValuationHint(
            existingEvent.occurredOn,
            activeEvents,
            existingEvent.id,
          );
          return {
            statusCode: 200 as const,
            body: {
              event: enrichHoldingEvent(existingEvent, holding, usersById, authContext.user),
              summary,
              hint,
            },
          };
        }
        throw new ConflictError('变动编号已被使用');
      }
    }

    const occurredOn = parsed.occurredOn && parsed.occurredOn.length > 0 ? parsed.occurredOn : today;
    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);

    const created = appendHoldingEvent(tx, {
      id: parsed.id,
      holding,
      activeEvents,
      draft: { ...parsed, occurredOn },
      currency: family.currency,
      today,
      actorId: authContext.user.id,
      nowIso,
    });

    const nextActiveEvents = [...activeEvents, created];
    const summary = computeHoldingSummary(holding, nextActiveEvents, today, family.currency);
    const hint = getBackdatedBeforeValuationHint(occurredOn, activeEvents);

    return {
      statusCode: 201 as const,
      body: {
        event: enrichHoldingEvent(created, holding, usersById, authContext.user),
        summary,
        hint,
      },
    };
  });
}

export function updateHoldingEvent(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  eventId: string,
  input: unknown,
  now: Date,
) {
  const parsed = parseOrThrow(updateHoldingEventSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const holding = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!holding) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, holding);

    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
    const target = activeEvents.find((event) => event.id === eventId);
    if (!target) {
      throw new NotFoundError('变动记录不存在');
    }
    if (target.version !== parsed.version) throw new ConflictError();

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { usersById } = buildLookupContext(tx, authContext.user.familyId);

    const nextOccurredOn = parsed.occurredOn ?? target.occurredOn;
    // An explicit total switches a per-unit valuation back to total-value mode.
    const useTotal = target.type === 'valuation' && Boolean(parsed.amount?.trim());
    const unitPrice = parsed.unitPrice !== undefined
      ? parsed.unitPrice
      : useTotal ? null : target.unitPrice;
    const quantity = parsed.quantity !== undefined
      ? parsed.quantity
      : useTotal ? null : target.quantity;
    const nextAmount = parsed.amount ??
      (unitPrice || target.unitPrice ? '' : centsToDecimalString(target.amountCents, family.currency));

    const errors = validateEditHoldingEvent({
      holding,
      currency: family.currency,
      existingEvents: activeEvents,
      targetEventId: eventId,
      occurredOn: nextOccurredOn,
      amount: nextAmount,
      unitPrice,
      quantity,
      today,
    });

    throwIfFieldErrors(errors);

    const candidate = {
      ...target,
      occurredOn: nextOccurredOn,
      amountCents: unitPrice ? 0 : toCents(normalizeAmountText(nextAmount)),
      quantity,
      unitPrice,
    };
    const nextActiveEvents = activeEvents.map((event) => event.id === eventId ? candidate : event);
    const amounts = repriceHistory(tx, nextActiveEvents, family.currency, nowIso, eventId);
    const updated = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
      id: target.id,
      holdingId: holding.id,
      expectedVersion: parsed.version,
      occurredOn: nextOccurredOn,
      amountCents: amounts.get(eventId)!,
      quantity,
      unitPrice,
      // A member has taken responsibility for the value, including after a date edit.
      provider: null,
      updatedAt: nowIso,
    });
    if (!updated) throw new ConflictError();

    const latestHolding = holdingsRepo.touchHoldingHistory(
      tx,
      holding,
      authContext.user.id,
      nowIso,
      target.type === 'buy_initial' ? nextOccurredOn : holding.firstBoughtOn,
    );
    if (!latestHolding) throw new NotFoundError('理财产品不存在');

    const summary = computeHoldingSummary(latestHolding, nextActiveEvents, today, family.currency);
    const hint = getBackdatedBeforeValuationHint(nextOccurredOn, nextActiveEvents, updated.id);

    return {
      event: enrichHoldingEvent(updated, latestHolding, usersById, authContext.user),
      summary,
      hint,
    };
  });
}

export function deleteHoldingEvent(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  eventId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const holding = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!holding) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, holding);

    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
    const target = activeEvents.find((event) => event.id === eventId);
    if (!target) {
      throw new NotFoundError('变动记录不存在');
    }

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const errors = validateDeleteHoldingEvent({
      holding,
      currency: family.currency,
      existingEvents: activeEvents,
      targetEventId: eventId,
      today,
    });
    throwIfFieldErrors(errors);

    const changed = holdingsRepo.softDeleteHoldingEvent(tx, holding.id, eventId, nowIso);
    if (changed === 0) {
      throw new NotFoundError('变动记录不存在');
    }

    const remaining = activeEvents.filter((event) => event.id !== eventId);
    repriceHistory(tx, remaining, family.currency, nowIso);
    holdingsRepo.touchHoldingHistory(tx, holding, authContext.user.id, nowIso);
    const summary = computeHoldingSummary(holding, remaining, today, family.currency);

    return {
      ok: true,
      id: eventId,
      deletedAt: nowIso,
      summary,
    };
  });
}

export function restoreHoldingEvent(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  eventId: string,
  now: Date,
) {
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const holding = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!holding) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, holding);

    const target = holdingsRepo.findHoldingEventForHolding(tx, holding.id, eventId, true);
    if (!target) {
      throw new NotFoundError('变动记录不存在');
    }

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { usersById } = buildLookupContext(tx, authContext.user.familyId);

    if (target.deletedAt === null) {
      const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
      return {
        event: enrichHoldingEvent(target, holding, usersById, authContext.user),
        summary: computeHoldingSummary(holding, activeEvents, today, family.currency),
      };
    }

    if (!isWithinRestoreGrace(target.deletedAt, now)) {
      throw new ValidationError('已超过撤销时限，无法恢复');
    }

    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
    const candidateRestored: HoldingEventRow = { ...target, deletedAt: null };
    const candidateEvents = [...activeEvents, candidateRestored];

    throwIfFieldErrors(
      validateResultingEventSequence(holding, candidateEvents, today, undefined, family.currency),
    );
    const amounts = repriceHistory(tx, candidateEvents, family.currency, nowIso, eventId);
    const restored = holdingsRepo.restoreHoldingEvent(
      tx,
      holding.id,
      eventId,
      amounts.get(eventId)!,
      nowIso,
    );
    if (!restored) {
      throw new NotFoundError('变动记录不存在');
    }

    holdingsRepo.touchHoldingHistory(tx, holding, authContext.user.id, nowIso);
    return {
      event: enrichHoldingEvent(restored, holding, usersById, authContext.user),
      summary: computeHoldingSummary(holding, candidateEvents, today, family.currency),
    };
  });
}
