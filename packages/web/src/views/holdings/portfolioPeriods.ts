import {
  addDays, addMonths, holdingPeriodGains,
  type HoldingReturnPoint, type PortfolioReturnPoint,
} from '@family-finance/shared';

export interface ReturnSummary {
  gainCents: number | null;
  returnPct: number | null;
  partial: boolean;
  expectedCount: number;
}

type Histories = readonly (readonly HoldingReturnPoint[])[];

export function dailySummary(histories: Histories, date: string, point?: PortfolioReturnPoint): ReturnSummary {
  // The series is sparse. An absent date can still have holdings awaiting a mark.
  const expectedCount = point?.expectedCount ?? histories.filter(points => {
    const last = points.at(-1);
    return points[0] && points[0].date <= date && last && (!last.settled || last.date >= date);
  }).length;
  return {
    gainCents: point?.dailyGainCents ?? null,
    returnPct: point?.dailyReturnPct ?? null,
    partial: !!point?.dailyCount && point.dailyCount < expectedCount,
    expectedCount,
  };
}

/** A confirmed trading or disclosure day belongs to its quote date.
 * Retain the calendar boundary rule for every unconfirmed gap. */
export function portfolioPeriod(histories: Histories, period: string, today: string): ReturnSummary {
  const annual = period.length === 4;
  const firstMonth = annual ? period + '-01' : period;
  const start = firstMonth + '-01';
  const previous = addDays(start, -1);
  const next = addMonths(firstMonth, annual ? 12 : 1) + '-01';
  const end = today < next ? today : addDays(next, -1);
  let expectedCount = 0;
  let gainCents: number | null = null;
  let baseCents = 0;
  let missingBase = false;
  let partial = false;

  for (const points of histories) {
    const first = points[0];
    const last = points.at(-1);
    if (end < start || !first || !last || first.date > end || (last.settled && last.date < start)) continue;
    expectedCount++;
    const slice = points.filter(point => start <= point.date && point.date <= end && point.kind !== 'pending');
    const opening = slice[0];
    const closing = slice.at(-1);
    const bar = holdingPeriodGains(slice, annual ? 'year' : 'month')[0];
    if (bar) gainCents = (gainCents ?? 0) + bar.gainCents;
    // When a month ends during a trading break, only a subsequent confirmed
    // quote can establish that no later price belonged to the earlier month.
    const following = closing && closing.date < end && end < today
      ? points.find(point => point.date > end && point.date <= today && point.kind !== 'pending')
      : undefined;
    const confirmedClose = following?.basis && following.fromDate === closing?.date;
    if (!bar || !opening || !closing ||
        (opening.kind !== 'initial' && opening.fromDate !== previous && !opening.basis) ||
        (!closing.settled && closing.date !== end && !confirmedClose)) {
      partial = true;
      continue;
    }

    // Each confirmed point carries the prior close plus purchases since that
    // close. Ignore pending trades here as their costs are in the next mark.
    let base = opening.baseCents;
    for (let i = 1; i < slice.length; i++) {
      base += slice[i]!.baseCents - slice[i - 1]!.marketCents;
    }
    if (base <= 0) missingBase = true;
    baseCents += base;
  }
  return {
    gainCents, expectedCount, partial: partial && gainCents !== null,
    returnPct: gainCents === null || partial || missingBase || !baseCents ? null : gainCents * 100 / baseCents,
  };
}
