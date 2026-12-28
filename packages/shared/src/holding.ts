import { HOLDING_REMINDER_DAYS, MESSAGES, type CurrencyCode } from './constants';
import { daysBetween, isIsoDate } from './date';
import { normalizeAmountText, toCents } from './money';
import type {
  FieldError,
  HoldingComputedSummary,
  HoldingEventDraft,
  HoldingEventRecord,
  HoldingRecord,
  HoldingStatus,
} from './types';
import { validateAmount, validateValuationAmount } from './validation';

export function sortHoldingEvents(
  events: ReadonlyArray<HoldingEventRecord>,
): HoldingEventRecord[] {
  return events
    .filter((event) => !event.deletedAt)
    .slice()
    .sort((left, right) => {
      if (left.occurredOn !== right.occurredOn) {
        return left.occurredOn < right.occurredOn ? -1 : 1;
      }
      if (left.seq !== right.seq) {
        return left.seq - right.seq;
      }
      if (left.createdAt !== right.createdAt) {
        return left.createdAt < right.createdAt ? -1 : 1;
      }
      return left.id < right.id ? -1 : 1;
    });
}

export function sortHoldingEventsNewestFirst(
  events: ReadonlyArray<HoldingEventRecord>,
): HoldingEventRecord[] {
  return sortHoldingEvents(events).reverse();
}

export function computeHoldingSummary(
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'>,
  events: ReadonlyArray<HoldingEventRecord>,
  today: string,
): HoldingComputedSummary {
  const ordered = sortHoldingEvents(events);
  let currentMarketCents = 0;
  let totalBoughtCents = 0;
  let totalRedeemedCents = 0;
  let lastValuationOn: string | null = null;
  let settledOn: string | null = null;
  let status: HoldingStatus = 'active';

  for (const event of ordered) {
    if (event.type === 'buy_initial' || event.type === 'buy_more') {
      totalBoughtCents += event.amountCents;
      currentMarketCents += event.amountCents;
    } else if (event.type === 'redeem_part') {
      totalRedeemedCents += event.amountCents;
      currentMarketCents -= event.amountCents;
    } else if (event.type === 'valuation') {
      currentMarketCents = event.amountCents;
      lastValuationOn = event.occurredOn;
    } else if (event.type === 'redeem_all') {
      totalRedeemedCents += event.amountCents;
      currentMarketCents = 0;
      status = 'settled';
      settledOn = event.occurredOn;
    }
  }

  const cumulativeGainCents = currentMarketCents + totalRedeemedCents - totalBoughtCents;
  const lastValueUpdatedOn = lastValuationOn ?? holding.firstBoughtOn;
  const daysSinceValuationUpdate = Math.max(0, daysBetween(lastValueUpdatedOn, today));
  const isValuationStale =
    status === 'active' && daysSinceValuationUpdate > HOLDING_REMINDER_DAYS;

  let daysUntilMaturity: number | null = null;
  let isMaturingSoonOrOverdue = false;
  if (holding.type === 'fixed' && holding.maturityOn) {
    daysUntilMaturity = daysBetween(today, holding.maturityOn);
    isMaturingSoonOrOverdue =
      status === 'active' && daysUntilMaturity <= HOLDING_REMINDER_DAYS;
  }

  return {
    status,
    currentMarketCents,
    totalBoughtCents,
    totalRedeemedCents,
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

function validateResultingEventSequence(
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'>,
  candidateEvents: ReadonlyArray<HoldingEventRecord>,
  today: string,
  negativeMarketMessage: string,
): FieldError[] {
  const ordered = sortHoldingEvents(candidateEvents);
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

  const summary = computeHoldingSummary(holding, ordered, today);
  if (summary.currentMarketCents < 0) {
    return [{ field: 'amount', message: negativeMarketMessage }];
  }

  return [];
}

export function validateNewHoldingEvent(options: {
  holding: Pick<HoldingRecord, 'id' | 'type' | 'firstBoughtOn' | 'maturityOn'>;
  existingEvents: ReadonlyArray<HoldingEventRecord>;
  draft: HoldingEventDraft;
  currency?: CurrencyCode;
  today: string;
}): FieldError[] {
  const { holding, existingEvents, draft, today } = options;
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

  const amountError =
    draft.type === 'valuation'
      ? validateValuationAmount(draft.amount, options.currency)
      : validateAmount(draft.amount, options.currency);
  if (amountError) {
    errors.push({ field: 'amount', message: amountError });
  }

  if (errors.length > 0) return errors;

  const maxSeq = activeEvents.reduce((highest, item) => Math.max(highest, item.seq), 0);
  const simulatedEvent: HoldingEventRecord = {
    id: '__candidate__',
    holdingId: holding.id,
    type: draft.type,
    amountCents: toCents(normalizeAmountText(draft.amount)),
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
  );
}

export function validateEditHoldingEvent(options: {
  holding: Pick<HoldingRecord, 'id' | 'type' | 'firstBoughtOn' | 'maturityOn'>;
  existingEvents: ReadonlyArray<HoldingEventRecord>;
  targetEventId: string;
  occurredOn: string;
  amount: string;
  currency?: CurrencyCode;
  today: string;
}): FieldError[] {
  const { holding, existingEvents, targetEventId, occurredOn, amount, today } = options;
  const activeEvents = sortHoldingEvents(existingEvents);
  const target = activeEvents.find((event) => event.id === targetEventId);
  if (!target) {
    return [{ field: 'id', message: '找不到这条变动记录' }];
  }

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

  const amountError =
    target.type === 'valuation'
      ? validateValuationAmount(amount, options.currency)
      : validateAmount(amount, options.currency);
  if (amountError) {
    errors.push({ field: 'amount', message: amountError });
  }

  if (errors.length > 0) return errors;

  const updatedHolding =
    target.type === 'buy_initial'
      ? { ...holding, firstBoughtOn: occurredOn }
      : holding;

  const candidateEvents = activeEvents.map((event) =>
    event.id === target.id
      ? {
          ...event,
          occurredOn,
          amountCents: toCents(normalizeAmountText(amount)),
        }
      : event,
  );

  return validateResultingEventSequence(
    updatedHolding,
    candidateEvents,
    today,
    MESSAGES.holdingMutationNegativeMarket,
  );
}

export function validateDeleteHoldingEvent(options: {
  holding: Pick<HoldingRecord, 'type' | 'firstBoughtOn' | 'maturityOn'>;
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
