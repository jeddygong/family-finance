import { randomUUID } from 'node:crypto';
import {
  BANK_PROVIDERS,
  bankForInstitution,
  isBankLink,
  MAX_HOLDING_NAME_LENGTH,
  MESSAGES,
  canMemberEditHolding,
  centsToDecimalString,
  computeHoldingReturns,
  computeHoldingSummary,
  countChars,
  currencySchema,
  dailyGainBasis,
  dailyGainPlan,
  decimalUnits,
  getBackdatedBeforeValuationHint,
  holdingEventCurrency,
  holdingTypeSchema,
  institutionNameSchema,
  isChinaWealthLink,
  isIsoDate,
  isWealthType,
  normalizeAmountText,
  replayHoldingEvents,
  resolveHoldingCurrency,
  settlementAmounts,
  sortHoldingEventsNewestFirst,
  sumActiveHoldingsOverview,
  toCents,
  todayInTimeZone,
  validateDeleteHoldingEvent,
  validateEditHoldingEvent,
  validateHoldingDraft,
  validateInvestmentFee,
  validateNewHoldingEvent,
  validateNote,
  validateResultingEventSequence,
  validateValuationAmount,
  validInstrumentField,
  type CurrencyCode,
  type FieldError,
  type HoldingComputedSummary,
  type HoldingEventDraft,
  type HoldingEventRecord,
} from '@family-finance/shared';
import { z as zod } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import type { AccountRow, FamilyRow, HoldingEventRow, HoldingRow, InstitutionRow, UserRow } from '../../db/schema';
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
import { rememberBankMapping, salesCodeSchema } from './bankMappings';
import { checkDefaultAccount, resolveFunding, touchInvestmentAccounts } from './funding';
import { listFamilyAccounts } from '../accounts/repository';
import { canManageAccount } from '../accounts/service';
import { readConfig, type MarketPreferences } from '../market/settings';
import type { BankPreviews } from '../market/bankPreviews';

const amountInputSchema = zod.union([zod.string(), zod.number()]).transform((value) =>
  typeof value === 'number' ? String(value) : value,
);

const institutionBodySchema = zod.object({
  name: institutionNameSchema,
});

const symbolSchema = zod.string().trim().refine(validInstrumentField, MESSAGES.invalidSymbol);
const exchangeSchema = zod.string().trim().refine(validInstrumentField, MESSAGES.invalidExchange);
const registrationSchema = zod.string().trim().max(32, MESSAGES.invalidSymbol);

function validateBankLink(chinaWealthRegCode: string, symbol: string, type: HoldingRow['type'], currency: CurrencyCode, family: FamilyRow) {
  if (chinaWealthRegCode && !isChinaWealthLink({ chinaWealthRegCode, symbol, type, currency }, family.currency)) {
    throw new ValidationError(MESSAGES.invalidSymbol);
  }
}

function validateDistributor(
  db: DbExecutor, family: FamilyRow, institution: InstitutionRow | undefined,
  next: Pick<HoldingRow, 'bankProvider' | 'salesCode' | 'type' | 'currency' | 'chinaWealthRegCode' | 'symbol' | 'exchange'>,
  existing?: HoldingRow,
) {
  const { bankProvider, salesCode } = next;
  const bank = institution && bankForInstitution(institution.name);
  const enabled = family.currency === 'CNY' && isWealthType(next.type) && bank && readConfig(db, family.id).bankEnabled;
  const unchanged = existing && isWealthType(existing.type) && institution?.id === existing.institutionId &&
    existing.salesCode === salesCode && existing.bankProvider === bankProvider;
  // Old manual holdings remain editable, and disabling the source never unlinks a holding.
  if (enabled && !salesCode && !unchanged) throw new ValidationError(MESSAGES.bankCodeRequired);
  if (bankProvider && ((!unchanged && (!enabled || bankProvider !== bank)) ||
    !isBankLink(next, family.currency) || next.symbol || next.exchange)) {
    throw new ValidationError(MESSAGES.bankLinkInvalid);
  }
}

// Keep fractional units and NAV as exact decimal text until conversion to money.
const decimalInputSchema = zod.string().trim().max(64).nullable()
  .transform((value) => value || null).optional();

const rateSchema = zod.string({ invalid_type_error: MESSAGES.usdRateInvalid }).trim().max(21, MESSAGES.usdRateInvalid).optional();
const fundingFields = {
  usdCnyRate: rateSchema,
  accountId: zod.string().trim().min(1, MESSAGES.accountRequired).nullable().optional(),
  funding: zod.enum(['account', 'historical']).optional(),
  fee: amountInputSchema.optional(),
  reinvest: zod.boolean().optional(),
};

const createHoldingSchema = zod.object({
  currency: currencySchema.optional(),
  initialAmountCurrency: currencySchema.optional(),
  valuationUsdCnyRate: rateSchema,
  defaultAccountId: zod.string().trim().min(1, MESSAGES.defaultAccountRequired).nullable().optional(),
  ...fundingFields,
  id: zod.string().uuid({ message: '记录编号格式不正确' }).optional(),
  name: zod.string().optional().default(''),
  symbol: symbolSchema.default(''),
  exchange: exchangeSchema.default(''),
  chinaWealthRegCode: registrationSchema.default(''),
  salesCode: salesCodeSchema.default(''),
  bankProvider: zod.enum(BANK_PROVIDERS).nullable().default(null),
  bankPreviewId: zod.string().uuid().optional(),
  rememberBankMapping: zod.boolean().optional(),
  institutionId: zod.string().trim().optional().default(''),
  type: holdingTypeSchema.optional().default('demand'),
  ownerUserId: zod.string().trim().optional(),
  initialAmount: amountInputSchema.optional().default(''),
  initialQuantity: decimalInputSchema,
  initialUnitPrice: decimalInputSchema,
  initialValuationOn: zod.string().refine(isIsoDate).optional(),
  firstBoughtOn: zod.string().trim().optional(),
  maturityOn: zod.string().trim().nullable().optional(),
  initialValuation: amountInputSchema.nullable().optional(),
  note: zod.string().optional().default(''),
});

const holdingEventEditSchema = zod.object({
  id: zod.string().trim().min(1),
  occurredOn: zod.string().trim().optional(),
  quantity: decimalInputSchema,
}).strict();

const updateHoldingSchema = zod.object({
  defaultAccountId: fundingFields.accountId,
  currency: currencySchema.optional(),
  version: zod
    .number({ required_error: '缺少记录版本号' })
    .int()
    .min(1, { message: '版本号无效' }),
  name: zod.string().optional(),
  symbol: symbolSchema.optional(),
  exchange: exchangeSchema.optional(),
  chinaWealthRegCode: registrationSchema.optional(),
  salesCode: salesCodeSchema.optional(),
  bankProvider: zod.enum(BANK_PROVIDERS).nullable().optional(),
  bankPreviewId: zod.string().uuid().optional(),
  rememberBankMapping: zod.boolean().optional(),
  institutionId: zod.string().trim().optional(),
  type: holdingTypeSchema.optional(),
  ownerUserId: zod.string().trim().optional(),
  firstBoughtOn: zod.string().trim().optional(),
  initialQuantity: decimalInputSchema,
  maturityOn: zod.string().trim().nullable().optional(),
  note: zod.string().optional(),
  eventEdits: zod.array(holdingEventEditSchema).max(200).optional(),
});

const createHoldingEventSchema = zod.object({
  ...fundingFields,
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
  ...fundingFields,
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
    usdCnyRate: rateSchema,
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
  const accountsById = new Map(listFamilyAccounts(executor, familyId).map(item => [item.id, item]));
  return { familyInstitutions, familyUsers, institutionsById, usersById, accountsById };
}

function enrichHolding(
  holding: HoldingRow,
  summary: HoldingComputedSummary,
  institutionsById: ReadonlyMap<string, InstitutionRow>,
  usersById: ReadonlyMap<string, UserRow>,
  accountsById: ReadonlyMap<string, AccountRow>,
  actor: AuthenticatedUser,
) {
  const institution = institutionsById.get(holding.institutionId);
  const owner = usersById.get(holding.ownerUserId);
  const account = holding.defaultAccountId ? accountsById.get(holding.defaultAccountId) : undefined;
  return {
    id: holding.id,
    name: holding.name,
    symbol: holding.symbol,
    exchange: holding.exchange,
    chinaWealthRegCode: holding.chinaWealthRegCode,
    salesCode: holding.salesCode,
    bankProvider: holding.bankProvider,
    bankProduct: holding.bankProduct,
    institutionId: holding.institutionId,
    institutionName: institution?.name ?? '未知机构',
    type: holding.type,
    currency: holding.currency,
    ownerUserId: holding.ownerUserId,
    ownerNickname: owner?.nickname ?? '未知成员',
    ownerStatus: owner?.status ?? 'removed',
    defaultAccountId: holding.defaultAccountId,
    defaultAccountName: account?.name ?? null,
    defaultAccountArchived: Boolean(account?.archivedAt),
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
  accountsById: ReadonlyMap<string, AccountRow>,
  actor: AuthenticatedUser,
) {
  const creator = usersById.get(event.createdBy);
  const account = event.accountId ? accountsById.get(event.accountId) : undefined;
  const cashEditable = !event.accountId || (!!account && !account.archivedAt && canManageAccount(actor, account));
  return {
    id: event.id,
    holdingId: event.holdingId,
    type: event.type,
    accountId: event.accountId ?? null,
    accountName: account?.name ?? null,
    accountArchived: Boolean(account?.archivedAt),
    feeCents: event.feeCents ?? 0,
    reinvest: event.reinvest ?? false,
    amountCents: event.amountCents,
    usdAmountCents: event.usdAmountCents ?? null,
    usdFeeCents: event.usdFeeCents ?? null,
    usdCnyRate: event.usdCnyRate ?? null,
    quantity: event.quantity ?? null,
    unitPrice: event.unitPrice ?? null,
    provider: event.provider ?? null,
    previousQuoteDate: event.previousQuoteDate ?? null,
    occurredOn: event.occurredOn,
    seq: event.seq,
    createdBy: event.createdBy,
    createdByNickname: creator?.nickname ?? '未知成员',
    createdByStatus: creator?.status ?? 'removed',
    version: event.version,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    canEdit: cashEditable && canMemberEditHolding({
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

const portfolioQuery = zod.object({ memberId: zod.string().trim().optional() });

function portfolioHistories(db: DatabaseClient['db'], familyId: string, query: unknown) {
  const { memberId } = parseOrThrow(portfolioQuery, query);
  return holdingsRepo.familyHoldingHistories(db, familyId, row => !memberId || row.ownerUserId === memberId);
}

export function getHoldingsPerformance(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  now: Date,
  query: unknown,
) {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const items = portfolioHistories(dbClient.db, family.id, query).map(({ holding, events }) => ({
    holdingId: holding.id,
    points: computeHoldingReturns(events, family.currency, holding.currency),
  }));
  return { today, items };
}

export function listHoldingsOverview(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  now: Date,
  query: unknown,
  settings: Pick<MarketPreferences, 'statusReader'>,
) {
  const { family, today } = getFamilyToday(dbClient.db, authContext.user.familyId, now);
  const { familyInstitutions, institutionsById, usersById, accountsById } = buildLookupContext(
    dbClient.db,
    family.id,
  );

  const histories = portfolioHistories(dbClient.db, family.id, query);
  const readMarket = settings.statusReader(family, now);
  const enrichedAll = histories.map(({ holding, events }) => {
    const summary = computeHoldingSummary(holding, events, today, family.currency);
    return {
      ...enrichHolding(holding, summary, institutionsById, usersById, accountsById, authContext.user),
      market: readMarket(holding, summary, events),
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
  settings: Pick<MarketPreferences, 'statusReader'>,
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

  const { institutionsById, usersById, accountsById } = buildLookupContext(
    dbClient.db,
    authContext.user.familyId,
  );
  const activeEvents = holdingsRepo.listActiveHoldingEvents(dbClient.db, holding.id);
  const summary = computeHoldingSummary(holding, activeEvents, today, family.currency);
  const orderedEvents = sortHoldingEventsNewestFirst(activeEvents).map((event) =>
    enrichHoldingEvent(event, holding, usersById, accountsById, authContext.user),
  );

  return {
    today,
    holding: {
      ...enrichHolding(holding, summary, institutionsById, usersById, accountsById, authContext.user),
      market: settings.statusReader(family, now)(holding, summary, activeEvents),
    },
    summary,
    events: orderedEvents,
  };
}

const retryConflict = '这笔记录已保存，但与本次提交内容不同，请刷新后核对';
type SavedEvent = Omit<HoldingEventRow, 'deletedAt'>;

// Keep all significant digits when comparing shares or NAV on retries.
function decimalKey(value?: string | null) {
  if (!value) return null;
  const result = decimalUnits(value);
  if (result === null) throw new ConflictError(retryConflict);
  return result;
}

function assertEventRetry(
  saved: SavedEvent | undefined,
  input: Omit<HoldingEventDraft, 'type' | 'occurredOn'> & {
    type: HoldingEventRow['type']; occurredOn?: string;
  },
  family: FamilyRow,
  entryCurrency: CurrencyCode = family.currency,
) {
  if (!saved) throw new ConflictError(retryConflict);
  // A retry can arrive after midnight. Resolve implicit dates at the original
  // save time, and compare a NAV input independently of subsequent repricing.
  const date = input.occurredOn || todayInTimeZone(family.timezone, new Date(saved.createdAt));
  const funding = saved.type === 'valuation' || saved.reinvest
    ? undefined : saved.accountId ? 'account' : 'historical';
  const amountMatches = input.unitPrice
    ? !input.amount.trim()
    : !validateValuationAmount(input.amount, entryCurrency)
      && toCents(normalizeAmountText(input.amount)) === (saved.usdAmountCents ?? saved.amountCents);
  if (
    input.type !== saved.type || date !== saved.occurredOn || !amountMatches ||
    (input.accountId ?? null) !== saved.accountId ||
    (input.funding && input.funding !== funding) ||
    (input.reinvest ?? false) !== saved.reinvest ||
    validateInvestmentFee(input.fee, entryCurrency) ||
    toCents(normalizeAmountText(input.fee)) !== (saved.usdFeeCents ?? saved.feeCents) ||
    decimalKey(input.usdCnyRate) !== decimalKey(saved.usdCnyRate) ||
    decimalKey(input.quantity) !== decimalKey(saved.quantity) ||
    decimalKey(input.unitPrice) !== decimalKey(saved.unitPrice)
  ) throw new ConflictError(retryConflict);
}

function initialDefaultAccount(input: zod.infer<typeof createHoldingSchema>) {
  return input.defaultAccountId === undefined ? input.accountId ?? null : input.defaultAccountId;
}

function assertHoldingRetry(
  holding: HoldingRow,
  events: readonly SavedEvent[],
  input: zod.infer<typeof createHoldingSchema>,
  family: FamilyRow,
) {
  const expectedCurrency = resolveHoldingCurrency({ type: input.type, currency: input.currency }, family.currency);
  const expectedInitialCurrency = input.initialAmountCurrency ?? expectedCurrency;
  if (
    holding.name !== input.name.trim() || holding.type !== input.type ||
    holding.currency !== expectedCurrency ||
    holding.institutionId !== input.institutionId || holding.note !== input.note.trim() ||
    holding.symbol !== input.symbol || holding.exchange !== input.exchange ||
    holding.chinaWealthRegCode !== input.chinaWealthRegCode ||
    holding.salesCode !== input.salesCode || holding.bankProvider !== input.bankProvider ||
    holding.ownerUserId !== (input.ownerUserId || holding.createdBy) ||
    holding.defaultAccountId !== initialDefaultAccount(input) ||
    holding.maturityOn !== (input.maturityOn?.trim() || null)
  ) throw new ConflictError(retryConflict);
  const buyInitial = events.find(event => event.type === 'buy_initial');
  const isForeign = expectedCurrency !== family.currency;
  if (isForeign && expectedInitialCurrency === family.currency && (buyInitial?.usdCnyRate != null || buyInitial?.usdAmountCents != null)) {
    throw new ConflictError(retryConflict);
  }
  assertEventRetry(buyInitial, {
    ...input, type: 'buy_initial', occurredOn: input.firstBoughtOn,
    quantity: input.initialQuantity, amount: input.initialAmount,
  }, family, expectedInitialCurrency);
  const valuation = events.find(event => event.type === 'valuation' && event.seq === 2 &&
    event.createdAt === holding.createdAt && event.createdBy === holding.createdBy && !event.provider);
  if (input.initialUnitPrice || input.initialValuation?.trim()) {
    const valuationRate = isForeign
      ? (input.valuationUsdCnyRate ?? (expectedInitialCurrency === expectedCurrency ? input.usdCnyRate : undefined))
      : undefined;
    assertEventRetry(valuation, {
      type: 'valuation', amount: input.initialValuation ?? '', unitPrice: input.initialUnitPrice,
      occurredOn: input.initialValuationOn,
      usdCnyRate: valuationRate,
    }, family, expectedCurrency);
  } else if (valuation) {
    throw new ConflictError(retryConflict);
  }
}

export function createHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  input: unknown,
  now: Date,
  settings: Pick<MarketPreferences, 'statusReader'>,
  previews: BankPreviews,
) {
  const parsed = parseOrThrow(createHoldingSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    if (parsed.id) {
      const existing = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, parsed.id, true);
      if (existing) {
        if (existing.createdBy !== authContext.user.id || existing.deletedAt) {
          throw new ConflictError('记录编号已被使用');
        }
        const body = getHoldingDetail(dbClient, authContext, existing.id, now, settings);
        assertHoldingRetry(existing, body.events, parsed, family);
        return { statusCode: 200, body };
      }
    }
    const { familyInstitutions, familyUsers, institutionsById, usersById, accountsById } = buildLookupContext(
      tx,
      authContext.user.familyId,
    );

    const institutionIds = new Set(familyInstitutions.map((item) => item.id));
    const activeMemberIds = new Set(
      familyUsers.filter((user) => user.status === 'active').map((user) => user.id),
    );

    const draft = {
      funding: parsed.funding,
      defaultAccountId: parsed.defaultAccountId,
      fee: parsed.fee,
      currency: parsed.currency,
      initialAmountCurrency: parsed.initialAmountCurrency,
      usdCnyRate: parsed.usdCnyRate,
      valuationUsdCnyRate: parsed.valuationUsdCnyRate,
      reinvest: parsed.reinvest,
      name: parsed.name,
      symbol: parsed.symbol,
      exchange: parsed.exchange,
      chinaWealthRegCode: parsed.chinaWealthRegCode,
      salesCode: parsed.salesCode,
      bankProvider: parsed.bankProvider,
      institutionId: parsed.institutionId,
      type: parsed.type,
      ownerUserId:
        parsed.ownerUserId && parsed.ownerUserId.length > 0
          ? parsed.ownerUserId
          : authContext.user.id,
      initialAmount: parsed.initialAmount,
      initialQuantity: parsed.initialQuantity ?? '',
      initialUnitPrice: parsed.initialUnitPrice ?? '',
      initialValuationOn: parsed.initialValuationOn,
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
    const holdingCurrency = resolveHoldingCurrency({ type: draft.type, currency: draft.currency }, family.currency);
    validateBankLink(draft.chinaWealthRegCode, draft.symbol, draft.type, holdingCurrency, family);
    if (draft.salesCode && !isWealthType(draft.type)) throw new ValidationError(MESSAGES.invalidSymbol);
    validateDistributor(tx, family, institutionsById.get(draft.institutionId), { ...draft, currency: holdingCurrency });
    const initialAmountCurrency = draft.initialAmountCurrency ?? holdingCurrency;

    const funding = resolveFunding('buy_initial', parsed);
    touchInvestmentAccounts(tx, authContext.user, draft.ownerUserId, [
      { accountId: funding.accountId, occurredOn: draft.firstBoughtOn },
    ]);
    const defaultAccountId = initialDefaultAccount(parsed);
    if (defaultAccountId && defaultAccountId !== funding.accountId) {
      checkDefaultAccount(authContext.user, draft.ownerUserId, accountsById.get(defaultAccountId));
    }
    const holdingId = parsed.id ?? randomUUID();
    const createdHolding = holdingsRepo.insertHolding(tx, {
      id: holdingId,
      familyId: authContext.user.familyId,
      name: draft.name.trim(),
      symbol: draft.symbol,
      exchange: draft.exchange,
      chinaWealthRegCode: draft.chinaWealthRegCode,
      salesCode: draft.salesCode,
      bankProvider: draft.bankProvider,
      bankProduct: previews.forSave({
        familyId: family.id, institutionId: draft.institutionId, bankProvider: draft.bankProvider,
        salesCode: draft.salesCode, currency: holdingCurrency,
      }, parsed.bankPreviewId, now),
      institutionId: draft.institutionId,
      type: draft.type,
      currency: holdingCurrency,
      ownerUserId: draft.ownerUserId,
      defaultAccountId,
      firstBoughtOn: draft.firstBoughtOn,
      maturityOn: draft.maturityOn.trim() || null,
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
        ...funding,
        quantity: parsed.initialQuantity,
        ...settlementAmounts(draft.initialAmount, draft.fee, draft.usdCnyRate, family.currency),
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
      const valuationRate = holdingCurrency !== family.currency
        ? (draft.valuationUsdCnyRate ?? (initialAmountCurrency === holdingCurrency ? draft.usdCnyRate : undefined))
        : undefined;
      createdEvents.push(
        appendHoldingEvent(tx, {
          holding: createdHolding,
          activeEvents: createdEvents,
          draft: {
            type: 'valuation',
            amount: draft.initialValuation,
            usdCnyRate: valuationRate,
            unitPrice: draft.initialUnitPrice || null,
            occurredOn: draft.initialValuationOn ?? today,
          },
          currency: family.currency,
          today,
          actor: authContext.user,
          nowIso,
          initial: true,
        }),
      );
    }

    // v1.7.0 clients omit this flag and confirm new mappings before submission.
    if (parsed.rememberBankMapping !== false) rememberBankMapping(tx, createdHolding);
    holdingsRepo.upsertLastInstitutionPreference(tx, authContext.user.id, draft.institutionId);

    const summary = computeHoldingSummary(createdHolding, createdEvents, today, family.currency);
    const orderedEvents = sortHoldingEventsNewestFirst(createdEvents).map((event) =>
      enrichHoldingEvent(event, createdHolding, usersById, accountsById, authContext.user),
    );

    return {
      statusCode: 201,
      body: {
        holding: enrichHolding(createdHolding, summary, institutionsById, usersById, accountsById, authContext.user),
        summary,
        events: orderedEvents,
      },
    };
  });
}

export function updateHolding(
  dbClient: DatabaseClient,
  authContext: AuthContext,
  holdingId: string,
  input: unknown,
  now: Date,
  previews: BankPreviews,
) {
  const parsed = parseOrThrow(updateHoldingSchema, input);
  const nowIso = now.toISOString();

  return dbClient.transactionImmediate((tx) => {
    const existing = holdingsRepo.findFamilyHolding(tx, authContext.user.familyId, holdingId);
    if (!existing) {
      throw new NotFoundError('理财产品不存在');
    }
    assertCanEditHolding(authContext.user, existing);
    if (existing.version !== parsed.version) {
      throw new ConflictError(MESSAGES.versionConflict);
    }

    const { family, today } = getFamilyToday(tx, authContext.user.familyId, now);
    const { familyInstitutions, familyUsers, institutionsById, usersById, accountsById } = buildLookupContext(
      tx,
      authContext.user.familyId,
    );
    const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, existing.id);
    const buyInitial = activeEvents.find((event) => event.type === 'buy_initial');

    const nextName = (parsed.name !== undefined ? parsed.name : existing.name).trim();
    const nextInstitutionId = parsed.institutionId ?? existing.institutionId;
    const nextType = parsed.type ?? existing.type;
    const nextCurrency = parsed.currency ?? existing.currency;
    // Only a deliberate move from ledger currency to a USD product can change
    // future entry currency. Historical postings retain their original amounts.
    const switchToUsd = nextType === 'usd_wealth' && parsed.currency === 'USD' &&
      existing.currency === family.currency && family.currency !== 'USD';
    if (nextType === 'usd_wealth' && family.currency === 'USD') {
      throw new ValidationError(MESSAGES.usdCnyOnly);
    }
    if ((nextCurrency !== existing.currency && !switchToUsd) ||
      (nextType === 'usd_wealth' && nextCurrency !== 'USD')) {
      throw new ValidationError(MESSAGES.usdTypeLocked);
    }
    // A USD bank product may be relabelled without changing the instrument.
    // Never infer a share class across quote currencies or unrelated types.
    const sameInstrument = nextCurrency === existing.currency &&
      (nextType === existing.type || (isWealthType(nextType) && isWealthType(existing.type)));
    const resetShare = !sameInstrument && (existing.chinaWealthRegCode || parsed.chinaWealthRegCode);
    const nextSymbol = parsed.symbol ?? (resetShare ? '' : existing.symbol);
    const nextRegCode = parsed.chinaWealthRegCode ??
      (sameInstrument && nextSymbol === existing.symbol ? existing.chinaWealthRegCode : '');
    const sameProduct = sameInstrument && nextInstitutionId === existing.institutionId &&
      nextSymbol === existing.symbol && nextRegCode === existing.chinaWealthRegCode;
    const keepSalesCode = sameProduct || (switchToUsd && nextInstitutionId === existing.institutionId);
    const nextSalesCode = parsed.salesCode ?? (keepSalesCode ? existing.salesCode : '');
    if (nextSalesCode && !isWealthType(nextType)) throw new ValidationError(MESSAGES.invalidSymbol);
    validateBankLink(nextRegCode, nextSymbol, nextType, nextCurrency, family);
    const nextBank = parsed.bankProvider !== undefined ? parsed.bankProvider :
      sameProduct && nextSalesCode === existing.salesCode ? existing.bankProvider : null;
    validateDistributor(tx, family, institutionsById.get(nextInstitutionId), {
      bankProvider: nextBank, type: nextType, salesCode: nextSalesCode, currency: nextCurrency,
      chinaWealthRegCode: nextRegCode, symbol: nextSymbol, exchange: parsed.exchange ?? existing.exchange,
    }, existing);
    const nextOwnerUserId = parsed.ownerUserId ?? existing.ownerUserId;
    const nextFirstBoughtOn = parsed.firstBoughtOn !== undefined ? parsed.firstBoughtOn : existing.firstBoughtOn;
    const rawMaturity =
      parsed.maturityOn !== undefined ? (parsed.maturityOn ?? '') : (existing.maturityOn ?? '');
    const nextMaturityOn = rawMaturity.trim() || null;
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
    } else if (nextOwnerUserId !== existing.ownerUserId && activeEvents.some(event => event.accountId)) {
      errors.push({ field: 'owner', message: '请先解除持仓变动与资金账户的关联再更换持有人' });
    }

    if (parsed.firstBoughtOn !== undefined && (!isIsoDate(nextFirstBoughtOn) || nextFirstBoughtOn > today)) {
      errors.push({ field: 'first-bought-on', message: MESSAGES.holdingBuyDateFuture });
    }

    if (nextType === 'fixed' && !nextMaturityOn) {
      errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityRequired });
    } else if (
      nextMaturityOn &&
      (!isIsoDate(nextMaturityOn) || (isIsoDate(nextFirstBoughtOn) && nextMaturityOn <= nextFirstBoughtOn))
    ) {
      errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityOrder });
    }

    const noteError = validateNote(nextNote);
    if (noteError) {
      errors.push({ field: 'note', message: noteError });
    }

    const editsById = new Map<string, { occurredOn: string; quantity: string | null }>();
    if (parsed.firstBoughtOn !== undefined || parsed.initialQuantity !== undefined) {
      if (!buyInitial) {
        throw new NotFoundError('变动记录不存在');
      }
      const nextInitialQuantity =
        parsed.initialQuantity !== undefined ? parsed.initialQuantity : buyInitial.quantity;
      if (nextFirstBoughtOn !== buyInitial.occurredOn || nextInitialQuantity !== buyInitial.quantity) {
        editsById.set(buyInitial.id, {
          occurredOn: nextFirstBoughtOn,
          quantity: nextInitialQuantity,
        });
      }
    }

    const seenEditIds = new Set<string>();
    for (const edit of parsed.eventEdits ?? []) {
      if (seenEditIds.has(edit.id)) {
        throw new ValidationError('不能重复编辑同一条变动记录');
      }
      seenEditIds.add(edit.id);
      const target = activeEvents.find((event) => event.id === edit.id);
      if (!target) {
        throw new NotFoundError('变动记录不存在');
      }
      const isAnchorValuation = target.type === 'valuation' && target.quantity !== null;
      if (target.type !== 'buy_more' && !isAnchorValuation) {
        throw new ValidationError('只能在这里编辑加仓或起始份额记录');
      }
      if (isAnchorValuation && edit.occurredOn !== undefined && edit.occurredOn !== target.occurredOn) {
        throw new ValidationError('只能在这里编辑加仓或起始份额记录');
      }
      const nextOccurredOn = edit.occurredOn ?? target.occurredOn;
      const nextQuantity = edit.quantity !== undefined ? edit.quantity : target.quantity;
      if (edit.occurredOn !== undefined && (!isIsoDate(nextOccurredOn) || nextOccurredOn > today)) {
        errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateFuture });
      }
      if (nextOccurredOn !== target.occurredOn || nextQuantity !== target.quantity) {
        editsById.set(target.id, { occurredOn: nextOccurredOn, quantity: nextQuantity });
      }
    }

    throwIfFieldErrors(errors);

    const candidateEvents = activeEvents.map((event) => {
      const patch = editsById.get(event.id);
      return patch ? { ...event, occurredOn: patch.occurredOn, quantity: patch.quantity } : event;
    });

    if (editsById.size > 0) {
      throwIfFieldErrors(
        validateResultingEventSequence(
          { type: nextType, currency: nextCurrency, firstBoughtOn: nextFirstBoughtOn, maturityOn: nextMaturityOn },
          candidateEvents,
          today,
          MESSAGES.holdingMutationNegativeMarket,
          family.currency,
        ),
      );

      const dateChangedCashEvents: Array<{ accountId: string | null; occurredOn: string }> = [];
      for (const [eventId, patch] of editsById) {
        const target = activeEvents.find((event) => event.id === eventId)!;
        if (target.accountId && patch.occurredOn !== target.occurredOn) {
          dateChangedCashEvents.push({ accountId: target.accountId, occurredOn: patch.occurredOn });
        }
      }
      if (dateChangedCashEvents.length > 0) {
        touchInvestmentAccounts(tx, authContext.user, nextOwnerUserId, dateChangedCashEvents);
      }
    }

    // Older clients omit the preference. Never carry it over to another owner.
    const ownerChanged = nextOwnerUserId !== existing.ownerUserId;
    const defaultAccountId = parsed.defaultAccountId === undefined
      ? (ownerChanged ? null : existing.defaultAccountId)
      : parsed.defaultAccountId;
    if (ownerChanged || defaultAccountId !== existing.defaultAccountId) {
      if (existing.defaultAccountId && !canManageAccount(authContext.user, existing)) {
        throw new ForbiddenError('无权操作此账户');
      }
      if (defaultAccountId) {
        checkDefaultAccount(authContext.user, nextOwnerUserId, accountsById.get(defaultAccountId));
      }
    }

    if (editsById.size > 0) {
      const amounts = repriceHistory(
        tx,
        candidateEvents,
        family.currency,
        nextCurrency,
        nowIso,
        new Set(editsById.keys()),
      );
      for (const [eventId, patch] of editsById) {
        const target = activeEvents.find((event) => event.id === eventId)!;
        const repriced = amounts.get(target.id)!;
        const updatedEvent = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
          id: target.id,
          holdingId: existing.id,
          expectedVersion: target.version,
          occurredOn: patch.occurredOn,
          quantity: patch.quantity,
          unitPrice: target.unitPrice,
          amountCents: repriced.amountCents,
          usdAmountCents: repriced.usdAmountCents,
          updatedAt: nowIso,
        });
        if (!updatedEvent) {
          throw new ConflictError();
        }
      }
    }

    const updated = holdingsRepo.updateHoldingWithOptimisticLock(tx, {
      id: existing.id,
      familyId: authContext.user.familyId,
      expectedVersion: parsed.version,
      name: nextName,
      symbol: nextSymbol,
      exchange: parsed.exchange ?? existing.exchange,
      chinaWealthRegCode: nextRegCode,
      salesCode: nextSalesCode,
      bankProvider: nextBank,
      bankProduct: previews.forSave({
        familyId: family.id, institutionId: nextInstitutionId, bankProvider: nextBank,
        salesCode: nextSalesCode, currency: nextCurrency,
      }, parsed.bankPreviewId, now, existing),
      institutionId: nextInstitutionId,
      type: nextType,
      currency: nextCurrency,
      ownerUserId: nextOwnerUserId,
      defaultAccountId,
      firstBoughtOn: nextFirstBoughtOn,
      maturityOn: nextMaturityOn,
      note: nextNote,
      updatedBy: authContext.user.id,
      updatedAt: nowIso,
    });

    if (!updated) {
      throw new ConflictError(MESSAGES.versionConflict);
    }

    // An explicit opt-in can share an unchanged holding. Legacy edits only
    // remember changed combinations so a note edit cannot restore a deleted link.
    const mappingChanged = !sameProduct || nextSalesCode !== existing.salesCode;
    if (parsed.rememberBankMapping ?? mappingChanged) rememberBankMapping(tx, updated);
    const latestEvents = holdingsRepo.listActiveHoldingEvents(tx, updated.id);
    const summary = computeHoldingSummary(updated, latestEvents, today, family.currency);

    return {
      holding: enrichHolding(updated, summary, institutionsById, usersById, accountsById, authContext.user),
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

    touchInvestmentAccounts(tx, authContext.user, existing.ownerUserId,
      holdingsRepo.listActiveHoldingEvents(tx, existing.id));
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
    const { institutionsById, usersById, accountsById } = buildLookupContext(tx, authContext.user.familyId);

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
    if (existing.deletedAt !== null) touchInvestmentAccounts(tx, authContext.user, target.ownerUserId, activeEvents);
    const summary = computeHoldingSummary(target, activeEvents, today, family.currency);
    const orderedEvents = sortHoldingEventsNewestFirst(activeEvents).map((event) =>
      enrichHoldingEvent(event, target, usersById, accountsById, authContext.user),
    );

    return {
      holding: enrichHolding(target, summary, institutionsById, usersById, accountsById, authContext.user),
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
  holdingCurrency: CurrencyCode,
  nowIso: string,
  pending?: string | ReadonlySet<string>,
) {
  const result = replayHoldingEvents(events, currency, holdingCurrency);
  throwIfFieldErrors(result.errors);
  const amounts = new Map(
    result.events.map((event) => [
      event.id,
      { amountCents: event.amountCents, usdAmountCents: event.usdAmountCents ?? null },
    ]),
  );
  const isPending = (id: string) =>
    typeof pending === 'string' ? id === pending : Boolean(pending?.has(id));
  for (const row of events) {
    if (!row.unitPrice || isPending(row.id)) continue;
    const repriced = amounts.get(row.id)!;
    if (repriced.amountCents === row.amountCents && repriced.usdAmountCents === (row.usdAmountCents ?? null)) {
      continue;
    }
    const updated = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
      id: row.id,
      holdingId: row.holdingId,
      expectedVersion: row.version,
      occurredOn: row.occurredOn,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      amountCents: repriced.amountCents,
      usdAmountCents: repriced.usdAmountCents,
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
    actor: Pick<AuthenticatedUser, 'id' | 'familyId' | 'role'>;
    nowIso: string;
    initial?: boolean;
    provider?: HoldingEventRow['provider'];
    previousQuoteDate?: string;
  },
) {
  const { holding, activeEvents, draft, currency, today, actor, nowIso } = options;
  throwIfFieldErrors(validateNewHoldingEvent({
    holding,
    currency,
    existingEvents: activeEvents,
    draft,
    today,
  }));
  const event: HoldingEventRow = {
    ...resolveFunding(draft.type, draft),
    id: options.id ?? randomUUID(),
    holdingId: holding.id,
    type: draft.type,
    ...settlementAmounts(draft.amount, draft.fee, draft.usdCnyRate, currency),
    quantity: draft.quantity ?? null,
    unitPrice: draft.unitPrice ?? null,
    provider: options.provider ?? null,
    previousQuoteDate: options.previousQuoteDate ?? null,
    occurredOn: draft.occurredOn,
    seq: holdingsRepo.getMaxEventSeqForHolding(tx, holding.id) + 1,
    createdBy: actor.id,
    version: 1,
    deletedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  touchInvestmentAccounts(tx, actor, holding.ownerUserId, [event]);
  const amounts = repriceHistory(tx, [...activeEvents, event], currency, holding.currency, nowIso, event.id);
  const repriced = amounts.get(event.id)!;
  event.amountCents = repriced.amountCents;
  event.usdAmountCents = repriced.usdAmountCents;
  const created = holdingsRepo.insertHoldingEvent(tx, event);
  if (!options.initial) {
    holdingsRepo.touchHoldingHistory(tx, holding, actor.id, nowIso);
  }
  return created;
}

const dailyGainSchema = zod.object({
  version: zod.number().int().positive(),
  today: zod.string().refine(isIsoDate),
  gain: zod.string().trim().max(32),
  previousValue: zod.string().trim().max(32).optional(),
  previousRate: rateSchema,
  usdCnyRate: rateSchema,
}).strict();

export function setDailyGain(
  dbClient: DatabaseClient, auth: AuthContext, holdingId: string, input: unknown, now: Date,
) {
  const parsed = parseOrThrow(dailyGainSchema, input);
  const actor = auth.user;
  const nowIso = now.toISOString();
  return dbClient.transactionImmediate(tx => {
    const { family, today } = getFamilyToday(tx, actor.familyId, now);
    const holding = holdingsRepo.findFamilyHolding(tx, family.id, holdingId);
    if (!holding) throw new NotFoundError('理财产品不存在');
    assertCanEditHolding(actor, holding);
    if (parsed.version !== holding.version || parsed.today !== today) throw new ConflictError();
    const currency = family.currency;
    const holdingCurrency = holding.currency;
    const foreign = holdingCurrency !== currency;
    let activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holdingId);
    const basis = dailyGainBasis(activeEvents, today, currency, holdingCurrency);
    const plan = dailyGainPlan(basis, parsed, currency, holdingCurrency);
    if ('error' in plan) throw new ValidationError('请核对当日收益、昨日市值和汇率');
    if (!foreign && (parsed.previousRate || parsed.usdCnyRate)) throw new ValidationError(MESSAGES.usdRateUnexpected);
    const ctx = { holding, currency, today, actor, nowIso };
    if (!basis.hasClose) {
      appendHoldingEvent(tx, {
        ...ctx, activeEvents,
        draft: { type: 'valuation', occurredOn: basis.yesterday, amount: parsed.previousValue!, usdCnyRate: parsed.previousRate },
      });
      activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holdingId);
    }
    const latest = sortHoldingEventsNewestFirst(activeEvents)[0];
    // Only replace a trailing manual total. Preserve price, quantity and provider history.
    if (latest?.type === 'valuation' && latest.occurredOn === today && !latest.provider &&
        holdingEventCurrency(latest, currency, holdingCurrency) === holdingCurrency &&
        !latest.unitPrice && !latest.quantity) {
      const updated = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
        id: latest.id, holdingId, expectedVersion: latest.version, occurredOn: today,
        ...settlementAmounts(plan.amount, undefined, parsed.usdCnyRate, currency),
        quantity: null, unitPrice: null, updatedAt: nowIso,
      });
      if (!updated) throw new ConflictError();
      holdingsRepo.touchHoldingHistory(tx, holding, actor.id, nowIso);
    } else {
      appendHoldingEvent(tx, {
        ...ctx, activeEvents,
        draft: { type: 'valuation', occurredOn: today, amount: plan.amount, usdCnyRate: parsed.usdCnyRate },
      });
    }
    const events = holdingsRepo.listActiveHoldingEvents(tx, holdingId);
    const summary = computeHoldingSummary(holding, events, today, currency);
    if (summary.dailyGainCents !== plan.dailyGainCents || summary.currentMarketCents !== plan.marketCents) {
      throw new ConflictError();
    }
    return { summary };
  });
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
          draft: { type: 'valuation', occurredOn, amount: item.amount, unitPrice: item.unitPrice, usdCnyRate: item.usdCnyRate },
          currency: family.currency,
          today,
          actor: authContext.user,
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
    const { usersById, accountsById } = buildLookupContext(tx, authContext.user.familyId);

    if (parsed.id) {
      const existingEvent = holdingsRepo.findHoldingEventById(tx, parsed.id);
      if (existingEvent) {
        if (
          existingEvent.holdingId === holding.id &&
          existingEvent.createdBy === authContext.user.id &&
          existingEvent.deletedAt === null
        ) {
          assertEventRetry(existingEvent, parsed, family, holding.currency);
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
              event: enrichHoldingEvent(existingEvent, holding, usersById, accountsById, authContext.user),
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
      actor: authContext.user,
      nowIso,
    });

    const nextActiveEvents = [...activeEvents, created];
    const summary = computeHoldingSummary(holding, nextActiveEvents, today, family.currency);
    const hint = getBackdatedBeforeValuationHint(occurredOn, activeEvents);

    return {
      statusCode: 201 as const,
      body: {
        event: enrichHoldingEvent(created, holding, usersById, accountsById, authContext.user),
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
    const { usersById, accountsById } = buildLookupContext(tx, authContext.user.familyId);

    const nextOccurredOn = parsed.occurredOn ?? target.occurredOn;
    // An explicit total switches a per-unit valuation back to total-value mode.
    const useTotal = target.type === 'valuation' && Boolean(parsed.amount?.trim());
    const unitPrice = parsed.unitPrice !== undefined
      ? parsed.unitPrice
      : useTotal ? null : target.unitPrice;
    const quantity = parsed.quantity !== undefined
      ? parsed.quantity
      : useTotal ? null : target.quantity;
    const entryCurrency = holdingEventCurrency(target, family.currency, holding.currency);
    const nextAmount = parsed.amount ??
      (unitPrice || target.unitPrice ? '' : centsToDecimalString(target.usdAmountCents ?? target.amountCents, entryCurrency));
    const nextFee = parsed.fee ?? centsToDecimalString(target.usdFeeCents ?? target.feeCents, entryCurrency);
    const usdCnyRate = parsed.usdCnyRate ?? target.usdCnyRate ?? undefined;

    const errors = validateEditHoldingEvent({
      holding,
      fee: nextFee,
      usdCnyRate,
      reinvest: parsed.reinvest,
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
      ...resolveFunding(target.type, parsed, target),
      occurredOn: nextOccurredOn,
      ...settlementAmounts(nextAmount, nextFee, usdCnyRate, family.currency),
      quantity,
      unitPrice,
    };
    touchInvestmentAccounts(tx, authContext.user, holding.ownerUserId, [target, candidate]);
    const nextActiveEvents = activeEvents.map((event) => event.id === eventId ? candidate : event);
    const amounts = repriceHistory(tx, nextActiveEvents, family.currency, holding.currency, nowIso, eventId);
    const repriced = amounts.get(eventId)!;
    const updated = holdingsRepo.updateHoldingEventWithOptimisticLock(tx, {
      id: target.id,
      holdingId: holding.id,
      expectedVersion: parsed.version,
      occurredOn: nextOccurredOn,
      accountId: candidate.accountId,
      reinvest: candidate.reinvest,
      feeCents: candidate.feeCents,
      usdAmountCents: repriced.usdAmountCents,
      usdFeeCents: candidate.usdFeeCents,
      usdCnyRate: candidate.usdCnyRate,
      amountCents: repriced.amountCents,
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

    const latestEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
    const summary = computeHoldingSummary(latestHolding, latestEvents, today, family.currency);
    const hint = getBackdatedBeforeValuationHint(nextOccurredOn, latestEvents, updated.id);

    return {
      event: enrichHoldingEvent(updated, latestHolding, usersById, accountsById, authContext.user),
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

    touchInvestmentAccounts(tx, authContext.user, holding.ownerUserId, [target]);
    const changed = holdingsRepo.softDeleteHoldingEvent(tx, holding.id, eventId, nowIso);
    if (changed === 0) {
      throw new NotFoundError('变动记录不存在');
    }

    const remaining = activeEvents.filter((event) => event.id !== eventId);
    repriceHistory(tx, remaining, family.currency, holding.currency, nowIso);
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
    const { usersById, accountsById } = buildLookupContext(tx, authContext.user.familyId);

    if (target.deletedAt === null) {
      const activeEvents = holdingsRepo.listActiveHoldingEvents(tx, holding.id);
      return {
        event: enrichHoldingEvent(target, holding, usersById, accountsById, authContext.user),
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
    touchInvestmentAccounts(tx, authContext.user, holding.ownerUserId, [candidateRestored]);
    const amounts = repriceHistory(tx, candidateEvents, family.currency, holding.currency, nowIso, eventId);
    const repriced = amounts.get(eventId)!;
    const restored = holdingsRepo.restoreHoldingEvent(
      tx,
      holding.id,
      eventId,
      repriced.amountCents,
      nowIso,
      repriced.usdAmountCents,
    );
    if (!restored) {
      throw new NotFoundError('变动记录不存在');
    }

    holdingsRepo.touchHoldingHistory(tx, holding, authContext.user.id, nowIso);
    return {
      event: enrichHoldingEvent(restored, holding, usersById, accountsById, authContext.user),
      summary: computeHoldingSummary(holding, candidateEvents, today, family.currency),
    };
  });
}
