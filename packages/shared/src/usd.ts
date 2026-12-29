import { MAX_CENTS, MESSAGES, type CurrencyCode } from './constants';
import { normalizeAmountText, toCents } from './money';
import type { FieldError, HoldingType } from './types';
import { decimalUnits } from './valuation';

export function isUsdCnyRate(rate?: string | null): boolean {
  return !!decimalUnits(rate?.trim() ?? '');
}

// The rate is yuan per dollar. Both amounts use cents, so only the rate
// contributes a scale. Round the gross and fee separately once, half up.
export function usdToCnyCents(usdCents: number, rate: string): number | null {
  const scaled = decimalUnits(rate.trim());
  if (!scaled || !Number.isSafeInteger(usdCents) || usdCents < 0) return null;
  const result = (BigInt(usdCents) * scaled + 50_000_000n) / 100_000_000n;
  return result > BigInt(MAX_CENTS) || (usdCents > 0 && !result) ? null : Number(result);
}

export function validateSettlement(
  type: HoldingType, currency: CurrencyCode, rate: string | undefined,
  entry: { amount: string; fee?: string; unitPrice?: string | null; quantity?: string | null },
): FieldError[] {
  const error = (message: string) => [{ field: 'usdCnyRate', message }];
  if (type !== 'usd_wealth') return rate === undefined ? [] : error(MESSAGES.usdRateUnexpected);
  if (currency !== 'CNY') return error(MESSAGES.usdCnyOnly);
  if (entry.quantity || entry.unitPrice) return error(MESSAGES.usdTotalOnly);
  if (!rate || !isUsdCnyRate(rate)) return error(MESSAGES.usdRateInvalid);
  if ([entry.amount, entry.fee].some(raw => usdToCnyCents(toCents(normalizeAmountText(raw)), rate) === null)) {
    return error(MESSAGES.usdConversionRange);
  }
  return [];
}

// Call after draft validation. Keep both representations in a single event,
// and never use a fresh rate while replaying or retrying a transaction.
export function settlementAmounts(amount: string, fee?: string, rate?: string) {
  const gross = toCents(normalizeAmountText(amount));
  const cost = toCents(normalizeAmountText(fee));
  if (rate === undefined) {
    return { amountCents: gross, feeCents: cost, usdAmountCents: null, usdFeeCents: null, usdCnyRate: null };
  }
  const amountCents = usdToCnyCents(gross, rate);
  const feeCents = usdToCnyCents(cost, rate);
  if (amountCents === null || feeCents === null) throw new RangeError(MESSAGES.usdConversionRange);
  return { amountCents, feeCents, usdAmountCents: gross, usdFeeCents: cost, usdCnyRate: rate.trim() };
}
