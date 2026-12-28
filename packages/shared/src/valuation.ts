import { DEFAULT_CURRENCY, MAX_CENTS, type CurrencyCode } from './constants';
import { currencyFractionDigits } from './money';

// A share or a NAV may have finer precision than the household currency. Keep
// decimals as text at the API boundary and round only the final market value.
const SCALE = 100_000_000n;
export const MAX_UNITS = 1_000_000_000_000n * SCALE - 1n;

export function decimalUnits(value: string): bigint | null {
  const text = value.trim();
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole!) * SCALE + BigInt(fraction.padEnd(8, '0'));
}

export function unitsText(units: bigint): string {
  const fraction = (units % SCALE).toString().padStart(8, '0').replace(/0+$/, '');
  return (units / SCALE).toString() + (fraction ? '.' + fraction : '');
}

export function unitValueCents(
  quantity: string,
  unitPrice: string,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): number | null {
  const count = decimalUnits(quantity);
  const price = decimalUnits(unitPrice);
  if (!count || price === null) return null;
  const step = currencyFractionDigits(currency) === 0 ? 100n : 1n;
  const divisor = SCALE * SCALE * step;
  const cents = ((count * price * 100n + divisor / 2n) / divisor) * step;
  return cents > BigInt(MAX_CENTS) ? null : Number(cents);
}
