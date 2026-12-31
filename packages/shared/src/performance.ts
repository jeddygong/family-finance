import { DEFAULT_CURRENCY, MAX_CENTS, MAX_QUOTE_GAP_DAYS, MESSAGES, type CurrencyCode } from './constants';
import { addDays, daysBetween } from './date';
import { currencyFractionDigits } from './money';
import { convertForeignCents } from './usd';
import type {
  FieldError,
  HoldingEventRecord,
  HoldingReturnPoint,
  PortfolioReturnPoint,
} from './types';
import { decimalUnits, MAX_UNITS, unitsText, unitValueCents } from './valuation';

/** Signed cash flow for a single trade, including any fee. Historical trades
 * use the same amounts for performance even when no account is linked. */
export function investmentCashDelta({
  type, amountCents, feeCents = 0, reinvest,
}: Pick<HoldingEventRecord, 'type' | 'amountCents' | 'feeCents' | 'reinvest'>): number {
  if (type === 'valuation' || (type === 'dividend' && reinvest)) return 0;
  if (type === 'buy_initial' || type === 'buy_more') return -(amountCents + feeCents);
  return amountCents - feeCents;
}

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

/** A gap in the ledger alone says nothing about holidays or disclosure dates.
 * Both closes must match the reported pair in the same denomination. */
function quoteBasis(
  previous: HoldingEventRecord | undefined,
  current: HoldingEventRecord | undefined,
): HoldingReturnPoint['basis'] {
  if (previous?.type !== 'valuation' || current?.type !== 'valuation' ||
      current.previousQuoteDate !== previous.occurredOn || current.provider !== previous.provider ||
      !!current.usdCnyRate !== !!previous.usdCnyRate) return;
  if (current.provider === 'eastmoney') return 'trading';
  if (current.provider === 'chinawealth' || current.provider === 'banks') return 'disclosure';
}

/**
 * Replay in ledger order. A quantity on the first NAV observation lets a legacy
 * amount-only holding start keeping units without inventing earlier transactions.
 * Later NAV observations use units at that point in history, including after edits.
 */
export function replayHoldingEvents(
  events: readonly HoldingEventRecord[],
  currency: CurrencyCode = DEFAULT_CURRENCY,
  holdingCurrency: CurrencyCode = currency,
) {
  const ordered = sortHoldingEvents(events);
  const points: HoldingReturnPoint[] = [];
  const errors: FieldError[] = [];
  let units: bigint | null = null;
  let lastUnitPrice: string | null = null;
  let currentMarketCents = 0;
  let usdMarketCents: number | null = null;
  let lastUsdCnyRate: string | undefined;
  let totalBoughtCents = 0;
  let totalRedeemedCents = 0;
  let totalDividendCents = 0;
  let cashDividendCents = 0;
  let totalFeeCents = 0;
  let lastValuationOn: string | null = null;
  let settledOn: string | null = null;
  let cumulativeGainCents = 0;
  let anchor: HoldingReturnPoint | null = null;
  let boughtSinceAnchor = 0;
  let previousMark: HoldingEventRecord | undefined;
  let mark: HoldingEventRecord | undefined;

  function fail(field: string, message: string) {
    if (!errors.length) errors.push({ field, message });
  }

  for (let i = 0; i < ordered.length; i++) {
    const event = ordered[i]!;
    let currentEvent = event;
    const { type, occurredOn: date, amountCents, feeCents = 0, reinvest = false } = event;
    const qtyText = event.quantity?.trim();
    const priceText = event.unitPrice?.trim();
    const delta = qtyText ? decimalUnits(qtyText) : null;
    if (qtyText && !delta) fail('quantity', MESSAGES.invalidQuantity);
    if (priceText && type !== 'valuation') fail('unit-price', MESSAGES.valuationConflict);
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) fail('amount', MESSAGES.amountMax);
    if (!Number.isSafeInteger(feeCents) || feeCents < 0 || feeCents > MAX_CENTS) {
      fail('fee', MESSAGES.invalidFee);
    } else if (currencyFractionDigits(currency) === 0 && feeCents % 100 !== 0) {
      fail('fee', MESSAGES.amountWhole);
    } else if (type === 'valuation' && feeCents) {
      fail('fee', MESSAGES.valuationFee);
    } else if ((type === 'redeem_part' || type === 'redeem_all' || type === 'dividend') && feeCents >= amountCents) {
      fail('fee', MESSAGES.feeExceedsProceeds);
    }
    if (reinvest && type !== 'dividend') fail('reinvest', MESSAGES.reinvestmentOnlyDividend);

    if (type === 'buy_initial') {
      units = delta;
    } else if (type === 'buy_more' || type === 'redeem_part' || reinvest) {
      if (units === null) {
        if (delta) fail('quantity', MESSAGES.trackingRequired);
      } else if (!delta) {
        fail('quantity', MESSAGES.quantityRequired);
      } else if (type === 'buy_more' || reinvest) {
        units += delta;
        if (units > MAX_UNITS) fail('quantity', MESSAGES.invalidQuantity);
      } else if (units <= delta) {
        fail('quantity', MESSAGES.quantityExceeded);
      } else {
        units -= delta;
      }
    } else if (type === 'valuation' && priceText && units === null) {
      if (!delta) fail('quantity', MESSAGES.trackingRequired);
      units = delta;
    } else if (qtyText) {
      fail('quantity', MESSAGES.unexpectedQuantity);
    }
    const quantity = units === null ? null : unitsText(units);

    const cashDelta = investmentCashDelta(event);
    totalFeeCents += feeCents;
    if (type === 'buy_initial' || type === 'buy_more') {
      totalBoughtCents -= cashDelta;
      boughtSinceAnchor -= cashDelta;
      currentMarketCents += amountCents;
    } else if (type === 'redeem_part') {
      totalRedeemedCents += cashDelta;
      currentMarketCents -= amountCents;
      if (event.usdAmountCents == null && currentMarketCents < 0) fail('amount', MESSAGES.holdingMutationNegativeMarket);
    } else if (type === 'redeem_all') {
      totalRedeemedCents += cashDelta;
      currentMarketCents = 0;
      if (units !== null) units = 0n;
      settledOn = date;
      mark = event;
    } else if (type === 'dividend') {
      totalDividendCents += amountCents;
      // A reinvestment stays in the position and is already in subsequent NAVs.
      if (reinvest) currentMarketCents += amountCents - feeCents;
      else cashDividendCents += cashDelta;
    } else if (type === 'valuation') {
      let value = amountCents;
      if (priceText) {
        if (decimalUnits(priceText) === null) fail('unit-price', MESSAGES.invalidUnitPrice);
        if (event.usdCnyRate) {
          const foreignValue = unitValueCents(quantity ?? '', priceText, holdingCurrency);
          if (foreignValue === null) {
            fail('unit-price', MESSAGES.valuationOverflow);
          } else {
            const converted = convertForeignCents(foreignValue, event.usdCnyRate, currency);
            if (converted === null) {
              fail('unit-price', MESSAGES.usdConversionRange);
            } else {
              value = converted;
              currentEvent = { ...event, amountCents: value, usdAmountCents: foreignValue };
              ordered[i] = currentEvent;
            }
          }
        } else {
          const computed = unitValueCents(quantity ?? '', priceText, currency);
          if (computed === null) fail('unit-price', MESSAGES.valuationOverflow);
          else value = computed;
          // Never mutate a source event while previewing a backdated change.
          currentEvent = { ...event, amountCents: value };
          ordered[i] = currentEvent;
        }
      }
      currentMarketCents = value;
      lastUnitPrice = priceText || null;
      lastValuationOn = date;
      mark = event;
    }

    // A partial sale removes foreign currency, not the household equivalent at the buy rate.
    // Only the remaining foreign balance is marked to the event's recorded rate.
    const skipFailedUnitValuation = type === 'valuation' && Boolean(priceText) && currentEvent === event;
    if (!skipFailedUnitValuation && currentEvent.usdAmountCents != null && currentEvent.usdCnyRate) {
      const foreign = currentEvent.usdAmountCents;
      if (type === 'buy_initial' || type === 'valuation' || type === 'redeem_all') {
        const balance = type === 'redeem_all' ? 0 : foreign;
        const converted = convertForeignCents(balance, currentEvent.usdCnyRate, currency);
        if (converted === null || balance > MAX_CENTS) fail('amount', MESSAGES.usdConversionRange);
        usdMarketCents = balance;
        lastUsdCnyRate = currentEvent.usdCnyRate;
        currentMarketCents = converted ?? 0;
      } else if (usdMarketCents !== null) {
        let balance: number = usdMarketCents;
        if (type === 'buy_more') balance += foreign;
        else if (type === 'redeem_part') balance -= foreign;
        else if (reinvest) balance += foreign - (currentEvent.usdFeeCents ?? 0);
        if (balance < 0) fail('amount', MESSAGES.holdingMutationNegativeMarket);
        const converted = convertForeignCents(balance, currentEvent.usdCnyRate, currency);
        if (converted === null || balance > MAX_CENTS) fail('amount', MESSAGES.usdConversionRange);
        usdMarketCents = balance;
        lastUsdCnyRate = currentEvent.usdCnyRate;
        currentMarketCents = converted ?? 0;
      } else {
        if (type === 'redeem_part' && currentMarketCents < 0) {
          fail('amount', MESSAGES.holdingMutationNegativeMarket);
        }
        lastUsdCnyRate = currentEvent.usdCnyRate;
      }
    } else if (currentEvent.usdAmountCents == null && (type !== 'dividend' || reinvest)) {
      // A backdated foreign mark may precede a trade or valuation recorded in
      // the original ledger currency. That balance has no known FX equivalent.
      usdMarketCents = null;
      lastUsdCnyRate = undefined;
    }

    if (ordered[i + 1]?.occurredOn === date) continue;
    cumulativeGainCents = currentMarketCents + totalRedeemedCents + cashDividendCents - totalBoughtCents;
    // Same-day marks are coalesced. Cash movements alone do not reset the
    // previous close. A purchase is the initial baseline, not a daily return.
    const span = anchor ? daysBetween(anchor.date, date) : 0;
    const basis = span > 1 && span <= MAX_QUOTE_GAP_DAYS ? quoteBasis(previousMark, mark) : undefined;
    const kind: HoldingReturnPoint['kind'] = !anchor
      ? 'initial'
      : !mark ? 'pending'
        : span === 1 || basis ? 'daily' : 'interval';
    const gainCents = anchor && mark ? cumulativeGainCents - anchor.cumulativeGainCents : null;
    // Treat purchases as opening flows and withdrawals as closing flows.
    const baseCents: number = (anchor?.marketCents ?? 0) + boughtSinceAnchor;
    const point: HoldingReturnPoint = {
      date, fromDate: anchor?.date ?? null, kind, gainCents, baseCents,
      ...(basis ? { basis } : {}),
      returnPct: gainCents !== null && baseCents > 0 ? (gainCents * 100) / baseCents : null,
      marketCents: currentMarketCents, cumulativeGainCents,
      quantity: settledOn && units !== null ? '0' : quantity, settled: !!settledOn,
    };
    points.push(point);
    if (kind !== 'pending') {
      anchor = point;
      boughtSinceAnchor = 0;
    }
    // A trade on an unpriced intervening date breaks quote adjacency while
    // retaining the earlier anchor for the full cash-flow-adjusted interval.
    previousMark = mark;
    mark = undefined;
  }

  return {
    events: ordered, errors, points, quantity: units === null ? null : unitsText(units),
    lastUnitPrice, currentMarketCents, usdMarketCents, lastUsdCnyRate, totalBoughtCents, totalRedeemedCents, totalDividendCents,
    totalFeeCents, cumulativeGainCents, lastValuationOn, settledOn,
  };
}

export function computeHoldingReturns(
  events: readonly HoldingEventRecord[],
  currency: CurrencyCode = DEFAULT_CURRENCY,
  holdingCurrency: CurrencyCode = currency,
): HoldingReturnPoint[] {
  return replayHoldingEvents(events, currency, holdingCurrency).points;
}

export type GainPeriod = 'day' | 'week' | 'month' | 'year';

function periodStart(date: string, period: GainPeriod) {
  if (period === 'day') return date;
  if (period === 'month') return date.slice(0, 7) + '-01';
  if (period === 'year') return date.slice(0, 4) + '-01-01';
  // Ledger dates already reflect the household timezone. Monday starts the week.
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/** Group the ordered, cash-flow-adjusted results from computeHoldingReturns.
 * An interval begins the day after its baseline close. If it crosses a period
 * boundary we cannot split it. Report the actual coverage of each bar. */
export function holdingPeriodGains(points: readonly HoldingReturnPoint[], period: GainPeriod) {
  const bars: { periodStart: string; from: string; to: string; gainCents: number }[] = [];
  for (const point of points) {
    const start = periodStart(point.date, period);
    if (point.kind === 'initial') {
      // Opening fees or a same-day change count towards longer periods, but
      // there is no comparable previous close for a daily gain.
      if (period !== 'day' && point.cumulativeGainCents !== 0) {
        bars.push({ periodStart: start, from: point.date, to: point.date, gainCents: point.cumulativeGainCents });
      }
      continue;
    }
    if (point.gainCents == null || !point.fromDate) continue;
    // A confirmed trading/disclosure return belongs to its quote date even
    // when the previous NAV fell in an earlier week, month or year.
    const from = point.kind === 'daily' ? point.date : addDays(point.fromDate, 1);
    if (from < start) continue;
    const bar = bars.at(-1);
    if (bar?.periodStart === start) {
      bar.to = point.date;
      bar.gainCents += point.gainCents;
    } else {
      bars.push({ periodStart: start, from, to: point.date, gainCents: point.gainCents });
    }
  }
  return bars;
}

/** Preserve settled gains. Never fill missing dates with zero or assign a
 * multi-day gain to its last day. Only publish a portfolio rate on full coverage. */
export function aggregateHoldingReturns(
  histories: readonly (readonly HoldingReturnPoint[])[],
  today: string,
): PortfolioReturnPoint[] {
  const changes = new Map<string, {
    opened: number; closed: number; delta: number; daily: number; base: number;
    count: number; intervals: number; missingBase: boolean;
  }>();
  function on(date: string) {
    let bucket = changes.get(date);
    if (!bucket) {
      bucket = { opened: 0, closed: 0, delta: 0, daily: 0, base: 0, count: 0, intervals: 0, missingBase: false };
      changes.set(date, bucket);
    }
    return bucket;
  }
  on(today);
  for (const points of histories) {
    let previous = 0;
    for (const [index, point] of points.entries()) {
      if (point.date > today) break;
      const bucket = on(point.date);
      if (!index) bucket.opened++;
      if (point.settled) bucket.closed++;
      bucket.delta += point.cumulativeGainCents - previous;
      previous = point.cumulativeGainCents;
      if (point.kind === 'interval') bucket.intervals++;
      if (point.kind !== 'daily' || point.gainCents === null) continue;
      bucket.count++;
      bucket.daily += point.gainCents;
      bucket.base += point.baseCents;
      if (point.baseCents <= 0) bucket.missingBase = true;
    }
  }
  let cumulativeGainCents = 0;
  let active = 0;
  return Array.from(changes.keys()).sort().map((date) => {
    const bucket = changes.get(date)!;
    cumulativeGainCents += bucket.delta;
    const expectedCount = active + bucket.opened;
    active = expectedCount - bucket.closed;
    return {
      date, cumulativeGainCents, expectedCount,
      dailyCount: bucket.count, intervalCount: bucket.intervals,
      dailyGainCents: bucket.count ? bucket.daily : null,
      dailyReturnPct: bucket.count === expectedCount && bucket.base > 0 && !bucket.missingBase
        ? (bucket.daily * 100) / bucket.base : null,
    };
  });
}
