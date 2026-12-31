import { MAX_CENTS, type CurrencyCode } from './constants';
import { addDays } from './date';
import { centsToDecimalString, normalizeAmountText, toCents } from './money';
import { investmentCashDelta, replayHoldingEvents } from './performance';
import type { HoldingEventRecord } from './types';
import { convertForeignCents } from './usd';
import { validateValuationAmount } from './validation';

export interface DailyGainInput {
  gain: string;
  previousValue?: string;
  previousRate?: string;
  usdCnyRate?: string;
}

/** A cash flow changes the position, but isn't investment income. Use the original
 * foreign postings for the foreign close and the booked domestic amounts for the return. */
export function dailyGainBasis(
  events: readonly HoldingEventRecord[],
  today: string,
  currency: CurrencyCode,
  holdingCurrency: CurrencyCode = currency,
) {
  const yesterday = addDays(today, -1);
  const foreign = holdingCurrency !== currency;
  const prior = replayHoldingEvents(events.filter(e => e.occurredOn <= yesterday), currency, holdingCurrency);
  const last = prior.points.at(-1);
  const hasClose = last?.date === yesterday && last.kind !== 'pending' && (!foreign || prior.usdMarketCents !== null);
  const current = events.filter(e => !e.deletedAt && e.occurredOn === today);
  let cash = 0;
  let usdCash = 0;
  for (const e of current) {
    cash += investmentCashDelta(e);
    if (e.usdAmountCents != null) {
      usdCash += investmentCashDelta({ ...e, amountCents: e.usdAmountCents, feeCents: e.usdFeeCents ?? 0 });
    }
  }
  return {
    yesterday, firstDay: !last, hasClose, cash, usdCash,
    // A local-currency trade made before a USD reclassification has no
    // original USD cash flow from which to infer a USD closing balance.
    missingForeignCash: foreign && current.some(e => e.usdAmountCents == null && investmentCashDelta(e) !== 0),
    closed: !!prior.settledOn || current.some(e => e.type === 'redeem_all'),
    previousCents: hasClose ? prior.currentMarketCents : null,
    previousUsdCents: hasClose ? prior.usdMarketCents : null,
  };
}

export function dailyGainPlan(
  basis: ReturnType<typeof dailyGainBasis>,
  input: DailyGainInput,
  currency: CurrencyCode,
  foreignOrCurrency: boolean | CurrencyCode,
) {
  if (basis.closed) return { error: 'closed' } as const;
  if (basis.firstDay) return { error: 'firstDay' } as const;
  if (basis.missingForeignCash) return { error: 'mixedFlows' } as const;
  const holdingCurrency: CurrencyCode = typeof foreignOrCurrency === 'boolean'
    ? (foreignOrCurrency ? 'USD' : currency)
    : foreignOrCurrency;
  const foreign = holdingCurrency !== currency;
  const unit = foreign ? holdingCurrency : currency;
  const raw = input.gain.trim();
  const magnitude = raw.replace(/^[+＋\-−－]/, '');
  if (validateValuationAmount(magnitude, unit)) return { error: 'gain' } as const;
  const gain = (/^[-−－]/.test(raw) ? -1 : 1) * toCents(normalizeAmountText(magnitude));
  let prior = foreign ? basis.previousUsdCents : basis.previousCents;
  let previousCents = basis.previousCents;
  if (!basis.hasClose) {
    if (validateValuationAmount(input.previousValue, unit)) return { error: 'previous' } as const;
    prior = toCents(normalizeAmountText(input.previousValue));
    previousCents = foreign ? convertForeignCents(prior, input.previousRate ?? '', currency) : prior;
  }
  if (prior == null || previousCents == null) return { error: 'previousRate' } as const;
  const close = prior + gain - (foreign ? basis.usdCash : basis.cash);
  if (close < 0 || close > MAX_CENTS) return { error: 'range' } as const;
  const marketCents = foreign ? convertForeignCents(close, input.usdCnyRate ?? '', currency) : close;
  if (marketCents == null) return { error: 'rate' } as const;
  return {
    amount: centsToDecimalString(close, unit), marketCents,
    dailyGainCents: marketCents + basis.cash - previousCents,
  };
}
