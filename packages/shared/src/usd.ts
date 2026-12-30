import { DEFAULT_CURRENCY, MAX_CENTS, MESSAGES, type CurrencyCode } from './constants';
import { currencyFractionDigits, normalizeAmountText, toCents } from './money';
import type { FieldError, HoldingType } from './types';
import { decimalUnits, unitValueCents } from './valuation';

export function isUsdCnyRate(rate?: string | null): boolean {
  return !!decimalUnits(rate?.trim() ?? '');
}

export function resolveHoldingCurrency(
  holding: { type: HoldingType; currency?: CurrencyCode },
  baseCurrency: CurrencyCode = DEFAULT_CURRENCY,
): CurrencyCode {
  return holding.currency ?? (holding.type === 'usd_wealth' ? 'USD' : baseCurrency);
}

// The rate is household currency per 1 unit of holding currency. Both amounts
// use hundredths, so only the rate contributes a scale. Round half up to the
// target currency's ledger precision (whole units for zero-decimal currencies).
export function convertForeignCents(
  foreignCents: number,
  rate: string,
  targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
): number | null {
  const scaled = decimalUnits(rate.trim());
  if (!scaled || !Number.isSafeInteger(foreignCents) || foreignCents < 0) return null;
  const step = currencyFractionDigits(targetCurrency) === 0 ? 100n : 1n;
  const divisor = 100_000_000n * step;
  const result = ((BigInt(foreignCents) * scaled + divisor / 2n) / divisor) * step;
  return result > BigInt(MAX_CENTS) || (foreignCents > 0 && !result) ? null : Number(result);
}

export function usdToCnyCents(usdCents: number, rate: string): number | null {
  return convertForeignCents(usdCents, rate, 'CNY');
}

export function validateSettlement(
  type: HoldingType,
  baseCurrency: CurrencyCode,
  rate: string | undefined,
  entry: {
    amount: string;
    fee?: string;
    unitPrice?: string | null;
    quantity?: string | null;
    holdingCurrency?: CurrencyCode;
    entryCurrency?: CurrencyCode;
  },
): FieldError[] {
  const error = (message: string) => [{ field: 'usdCnyRate', message }];
  const holdingCurrency = entry.holdingCurrency ?? (type === 'usd_wealth' ? 'USD' : baseCurrency);
  if (type === 'usd_wealth' && baseCurrency === 'USD') return error(MESSAGES.usdCnyOnly);
  if (type === 'usd_wealth' && holdingCurrency !== 'USD') return error(MESSAGES.usdTypeLocked);
  const entryCurrency = entry.entryCurrency ?? holdingCurrency;
  if (entryCurrency === baseCurrency) return rate === undefined ? [] : error(MESSAGES.usdRateUnexpected);
  if (!rate || !isUsdCnyRate(rate)) return error(MESSAGES.usdRateInvalid);
  if (entry.unitPrice?.trim()) {
    if (entry.quantity?.trim()) {
      const foreignCents = unitValueCents(entry.quantity, entry.unitPrice, entryCurrency);
      if (foreignCents === null || convertForeignCents(foreignCents, rate, baseCurrency) === null) {
        return error(MESSAGES.usdConversionRange);
      }
    }
    return [];
  }
  const values = [entry.amount, entry.fee].filter((raw): raw is string => Boolean(raw?.trim()));
  if (values.some((raw) => convertForeignCents(toCents(normalizeAmountText(raw)), rate, baseCurrency) === null)) {
    return error(MESSAGES.usdConversionRange);
  }
  return [];
}

// Call after draft validation. Keep both representations in a single event,
// and never use a fresh rate while replaying or retrying a transaction.
export function settlementAmounts(
  amount: string,
  fee?: string,
  rate?: string,
  targetCurrency: CurrencyCode = DEFAULT_CURRENCY,
) {
  const gross = toCents(normalizeAmountText(amount));
  const cost = toCents(normalizeAmountText(fee));
  if (rate === undefined) {
    return { amountCents: gross, feeCents: cost, usdAmountCents: null, usdFeeCents: null, usdCnyRate: null };
  }
  const amountCents = convertForeignCents(gross, rate, targetCurrency);
  const feeCents = convertForeignCents(cost, rate, targetCurrency);
  if (amountCents === null || feeCents === null) throw new RangeError(MESSAGES.usdConversionRange);
  return { amountCents, feeCents, usdAmountCents: gross, usdFeeCents: cost, usdCnyRate: rate.trim() };
}
