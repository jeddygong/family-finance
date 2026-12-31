import { DEFAULT_CURRENCY, HOLDING_REMINDER_DAYS, MESSAGES, type CurrencyCode } from './constants';
import { daysBetween, isIsoDate } from './date';
import { centsToDecimalString } from './money';
import { resolveHoldingCurrency, settlementAmounts, validateSettlement } from './usd';
import type {
  FieldError,
  HoldingComputedSummary,
  HoldingEventDraft,
  HoldingEventRecord,
  HoldingRecord,
} from './types';
import { replayHoldingEvents, sortHoldingEvents } from './performance';
import { validateAmount, validateInvestmentFee, validateValuationAmount } from './validation';

export function computeHoldingSummary(
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'> & Partial<Pick<HoldingRecord, 'currency'>>,
  events: ReadonlyArray<HoldingEventRecord>,
  today: string,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): HoldingComputedSummary {
  const holdingCurrency = resolveHoldingCurrency(holding, currency);
  const replay = replayHoldingEvents(events, currency, holdingCurrency);
  const {
    currentMarketCents, totalBoughtCents, totalRedeemedCents, totalDividendCents, totalFeeCents,
    lastValuationOn, settledOn, cumulativeGainCents, quantity, lastUnitPrice,
  } = replay;
  const status = settledOn ? 'settled' : 'active';
  const latestGain = replay.points.findLast(point => point.date <= today && point.gainCents !== null) ?? null;
  const daily = latestGain?.date === today && latestGain.kind === 'daily' ? latestGain : null;
  const lastValueUpdatedOn = lastValuationOn ?? holding.firstBoughtOn;
  const daysSinceValuationUpdate = Math.max(0, daysBetween(lastValueUpdatedOn, today));
  const isValuationStale =
    status === 'active' && daysSinceValuationUpdate > HOLDING_REMINDER_DAYS;

  let daysUntilMaturity: number | null = null;
  let isMaturingSoonOrOverdue = false;
  if (holding.maturityOn) {
    daysUntilMaturity = daysBetween(today, holding.maturityOn);
    isMaturingSoonOrOverdue =
      status === 'active' && daysUntilMaturity <= HOLDING_REMINDER_DAYS;
  }

  return {
    status,
    hasBuyMore: replay.events.some(event => event.type === 'buy_more'),
    currentMarketCents,
    ...(replay.usdMarketCents !== null ? { usdMarketCents: replay.usdMarketCents } : {}),
    ...(replay.lastUsdCnyRate ? { lastUsdCnyRate: replay.lastUsdCnyRate } : {}),
    totalBoughtCents,
    totalRedeemedCents,
    totalDividendCents,
    totalFeeCents,
    quantity,
    lastUnitPrice,
    dailyGainCents: daily?.gainCents ?? null,
    dailyReturnPct: daily?.returnPct ?? null,
    latestGain,
    cumulativeReturnPct: totalBoughtCents > 0 ? (cumulativeGainCents * 100) / totalBoughtCents : null,
    cumulativeGainCents,
    lastValuationOn,
    lastValueUpdatedOn,
    settledOn,
    isMaturingSoonOrOverdue,
    daysUntilMaturity,
    isValuationStale,
    daysSinceValuationUpdate,
  };
}

export function sumActiveHoldingsOverview(
  summaries: ReadonlyArray<
    Pick<HoldingComputedSummary, 'status' | 'currentMarketCents' | 'cumulativeGainCents'>
  >,
): { totalMarketCents: number; totalGainCents: number } {
  let totalMarketCents = 0;
  let totalGainCents = 0;
  for (const summary of summaries) {
    if (summary.status !== 'active') continue;
    totalMarketCents += summary.currentMarketCents;
    totalGainCents += summary.cumulativeGainCents;
  }
  return { totalMarketCents, totalGainCents };
}

export function getBackdatedBeforeValuationHint(
  occurredOn: string,
  events: ReadonlyArray<HoldingEventRecord>,
  excludeEventId?: string,
): string {
  if (!isIsoDate(occurredOn)) return '';
  const hasLaterValuation = events.some(
    (event) =>
      !event.deletedAt &&
      event.id !== excludeEventId &&
      event.type === 'valuation' &&
      event.occurredOn > occurredOn,
  );
  return hasLaterValuation ? MESSAGES.holdingBackdatedBeforeValuationHint : '';
}

export function validateResultingEventSequence(
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'> & Partial<Pick<HoldingRecord, 'currency'>>,
  candidateEvents: ReadonlyArray<HoldingEventRecord>,
  today: string,
  negativeMarketMessage: string = MESSAGES.holdingMutationNegativeMarket,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): FieldError[] {
  const holdingCurrency = resolveHoldingCurrency(holding, currency);
  const { events: ordered, errors } = replayHoldingEvents(candidateEvents, currency, holdingCurrency);
  if (ordered.some((row) => row.occurredOn < holding.firstBoughtOn)) {
    return [{ field: 'occurred-on', message: MESSAGES.holdingEventDateBeforeInitial }];
  }
  if (ordered.some((row) => row.occurredOn > today)) {
    return [{ field: 'occurred-on', message: MESSAGES.holdingEventDateFuture }];
  }
  if (holding.maturityOn && holding.firstBoughtOn >= holding.maturityOn) {
    return [{ field: 'occurred-on', message: MESSAGES.initialDateMaturity }];
  }
  const redeemAllEvents = ordered.filter((event) => event.type === 'redeem_all');
  if (redeemAllEvents.length > 1) {
    return [{ field: 'type', message: '已结清的产品不能重复录入全部赎回' }];
  }

  const redeemAll = redeemAllEvents[0];
  if (redeemAll) {
    const hasLaterDate = ordered.some(
      (event) => event.id !== redeemAll.id && event.occurredOn > redeemAll.occurredOn,
    );
    if (hasLaterDate) {
      return [{ field: 'occurred-on', message: MESSAGES.holdingRedeemAllNotLatest }];
    }
    const lastOrdered = ordered[ordered.length - 1];
    if (lastOrdered && lastOrdered.id !== redeemAll.id) {
      return [{ field: 'occurred-on', message: MESSAGES.holdingRedeemAllNotLatest }];
    }
  }

  return errors.map((error) => error.message === MESSAGES.holdingMutationNegativeMarket
    ? { ...error, message: negativeMarketMessage }
    : error);
}

function eventAmountError(
  type: HoldingEventRecord['type'],
  amount: string,
  unitPrice?: string | null,
  currency?: CurrencyCode,
): string {
  if (unitPrice?.trim()) {
    return type === 'valuation' && !amount.trim() ? '' : MESSAGES.valuationConflict;
  }
  return type === 'valuation' ? validateValuationAmount(amount, currency) : validateAmount(amount, currency);
}

export function validateNewHoldingEvent(options: {
  holding: Pick<HoldingRecord, 'id' | 'type' | 'firstBoughtOn' | 'maturityOn'> & Partial<Pick<HoldingRecord, 'currency'>>;
  existingEvents: ReadonlyArray<HoldingEventRecord>;
  draft: HoldingEventDraft;
  currency?: CurrencyCode;
  today: string;
}): FieldError[] {
  const { holding, existingEvents, draft, today } = options;
  const baseCurrency = options.currency ?? DEFAULT_CURRENCY;
  const holdingCurrency = resolveHoldingCurrency(holding, baseCurrency);
  const activeEvents = sortHoldingEvents(existingEvents);
  if (activeEvents.some((event) => event.type === 'redeem_all')) {
    return [{ field: 'type', message: '已结清的产品不能再录入变动' }];
  }

  const errors: FieldError[] = [];
  if (!isIsoDate(draft.occurredOn) || draft.occurredOn > today) {
    errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateFuture });
  } else if (draft.occurredOn < holding.firstBoughtOn) {
    errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateBeforeInitial });
  }

  const amountError = eventAmountError(draft.type, draft.amount, draft.unitPrice, holdingCurrency);
  if (amountError) {
    errors.push({ field: 'amount', message: amountError });
  }
  const feeError = validateInvestmentFee(draft.fee, holdingCurrency);
  if (feeError) errors.push({ field: 'fee', message: feeError });

  if (errors.length > 0) return errors;

  const fxErrors = validateSettlement(holding.type, baseCurrency, draft.usdCnyRate, {
    ...draft,
    holdingCurrency,
    entryCurrency: holdingCurrency,
  });
  if (fxErrors.length) return fxErrors;
  const maxSeq = activeEvents.reduce((highest, item) => Math.max(highest, item.seq), 0);
  const simulatedEvent: HoldingEventRecord = {
    id: '__candidate__',
    holdingId: holding.id,
    type: draft.type,
    quantity: draft.quantity,
    unitPrice: draft.unitPrice,
    ...settlementAmounts(draft.amount, draft.fee, draft.usdCnyRate, baseCurrency),
    reinvest: draft.reinvest,
    occurredOn: draft.occurredOn,
    seq: maxSeq + 1,
    createdBy: '__actor__',
    version: 1,
    deletedAt: null,
    createdAt: `${today}T23:59:59`,
    updatedAt: `${today}T23:59:59`,
  };

  const negativeMessage =
    draft.type === 'redeem_part'
      ? MESSAGES.holdingRedeemExceedsMarket
      : MESSAGES.holdingMutationNegativeMarket;

  return validateResultingEventSequence(
    holding,
    [...activeEvents, simulatedEvent],
    today,
    negativeMessage,
    baseCurrency,
  );
}

/** A change of product type does not change the currency in which an older
 * trade or valuation was entered. Only foreign entries carry an FX snapshot. */
export function holdingEventCurrency(
  event: Pick<HoldingEventRecord, 'usdAmountCents' | 'usdCnyRate'>,
  baseCurrency: CurrencyCode,
  holdingCurrency: CurrencyCode,
): CurrencyCode {
  return event.usdAmountCents == null && event.usdCnyRate == null ? baseCurrency : holdingCurrency;
}

export function validateEditHoldingEvent(options: {
  holding: Pick<HoldingRecord, 'id' | 'type' | 'firstBoughtOn' | 'maturityOn'> & Partial<Pick<HoldingRecord, 'currency'>>;
  existingEvents: ReadonlyArray<HoldingEventRecord>;
  targetEventId: string;
  occurredOn: string;
  amount: string;
  usdCnyRate?: string;
  fee?: string;
  reinvest?: boolean;
  quantity?: string | null;
  unitPrice?: string | null;
  currency?: CurrencyCode;
  today: string;
}): FieldError[] {
  const { holding, existingEvents, targetEventId, occurredOn, amount, today } = options;
  const baseCurrency = options.currency ?? DEFAULT_CURRENCY;
  const holdingCurrency = resolveHoldingCurrency(holding, baseCurrency);
  const activeEvents = sortHoldingEvents(existingEvents);
  const target = activeEvents.find((event) => event.id === targetEventId);
  if (!target) {
    return [{ field: 'id', message: '找不到这条变动记录' }];
  }

  const entryCurrency = holdingEventCurrency(target, baseCurrency, holdingCurrency);

  const effectiveMinDate =
    target.type === 'buy_initial' ? '0000-01-01' : holding.firstBoughtOn;
  const errors: FieldError[] = [];
  if (!isIsoDate(occurredOn) || occurredOn > today) {
    errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateFuture });
  } else if (occurredOn < effectiveMinDate) {
    errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateBeforeInitial });
  }

  if (target.type === 'buy_initial') {
    const otherEarlier = activeEvents.some(
      (event) => event.id !== target.id && event.occurredOn < occurredOn,
    );
    if (otherEarlier) {
      errors.push({ field: 'occurred-on', message: MESSAGES.holdingEventDateBeforeInitial });
    }
  }

  const quantity = options.quantity === undefined ? target.quantity : options.quantity;
  const unitPrice = options.unitPrice === undefined ? target.unitPrice : options.unitPrice;
  const amountError = eventAmountError(target.type, amount, unitPrice, entryCurrency);
  if (amountError) {
    errors.push({ field: 'amount', message: amountError });
  }
  const feeError = validateInvestmentFee(options.fee, entryCurrency);
  if (feeError) errors.push({ field: 'fee', message: feeError });

  if (errors.length > 0) return errors;

  const rate = options.usdCnyRate ?? target.usdCnyRate ?? undefined;
  const fee = options.fee ?? centsToDecimalString(target.usdFeeCents ?? target.feeCents ?? 0, entryCurrency);
  const fxErrors = validateSettlement(holding.type, baseCurrency, rate, {
    amount, fee, quantity, unitPrice, holdingCurrency, entryCurrency,
  });
  if (fxErrors.length) return fxErrors;
  const updatedHolding =
    target.type === 'buy_initial'
      ? { ...holding, firstBoughtOn: occurredOn }
      : holding;

  const candidateEvents = activeEvents.map((event) =>
    event.id === target.id
      ? {
          ...event,
          occurredOn,
          quantity,
          unitPrice,
          ...settlementAmounts(amount, fee, rate, baseCurrency),
          reinvest: options.reinvest ?? target.reinvest,
        }
      : event,
  );

  return validateResultingEventSequence(
    updatedHolding,
    candidateEvents,
    today,
    MESSAGES.holdingMutationNegativeMarket,
    baseCurrency,
  );
}

export function validateDeleteHoldingEvent(options: {
  currency?: CurrencyCode;
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'> & Partial<Pick<HoldingRecord, 'currency'>>;
  existingEvents: ReadonlyArray<HoldingEventRecord>;
  targetEventId: string;
  today: string;
}): FieldError[] {
  const { holding, existingEvents, targetEventId, today } = options;
  const activeEvents = sortHoldingEvents(existingEvents);
  const target = activeEvents.find((event) => event.id === targetEventId);
  if (!target) {
    return [{ field: 'id', message: '找不到这条变动记录' }];
  }
  if (target.type === 'buy_initial') {
    return [{ field: 'id', message: '首次买入记录不能单独删除，如需移除请删除整个产品' }];
  }

  const remaining = activeEvents.filter((event) => event.id !== target.id);
  return validateResultingEventSequence(
    holding,
    remaining,
    today,
    MESSAGES.holdingMutationNegativeMarket,
    options.currency,
  );
}

export function canMemberEditHolding(options: {
  actorUserId: string;
  actorRole: 'admin' | 'member';
  holding: Pick<HoldingRecord, 'ownerUserId' | 'createdBy'>;
}): boolean {
  if (options.actorRole === 'admin') return true;
  return (
    options.holding.ownerUserId === options.actorUserId ||
    options.holding.createdBy === options.actorUserId
  );
}

export function canMemberEditTransaction(options: {
  actorUserId: string;
  actorRole: 'admin' | 'member';
  transactionCreatedBy: string;
}): boolean {
  if (options.actorRole === 'admin') return true;
  return options.transactionCreatedBy === options.actorUserId;
}
