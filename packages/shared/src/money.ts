import { DEFAULT_CURRENCY, type CurrencyCode } from './constants';

export function currencyFractionDigits(currency: CurrencyCode): 0 | 2 {
  // Use one ledger precision on every client and server. Intl defaults for
  // currencies such as HUF and IDR vary across ICU versions.
  return currency === 'JPY' || currency === 'KRW' || currency === 'VND' ? 0 : 2;
}

const formatters = new Map<string, Intl.NumberFormat>();

function moneyFormatter(currency: CurrencyCode, locale: string): Intl.NumberFormat {
  const key = `${currency}:${locale}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    const digits = currencyFractionDigits(currency);
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

export function getCurrencySymbol(currency: CurrencyCode, locale: string): string {
  const parts = moneyFormatter(currency, locale).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value ?? currency;
}

export function formatMoney(
  cents: number,
  currency: CurrencyCode = DEFAULT_CURRENCY,
  locale = 'zh-CN',
): string {
  const formatter = moneyFormatter(currency, locale);
  const amount = Math.trunc(cents) / 100;
  // Preserve the original sign placement for negative Chinese yuan balances.
  if (amount < 0 && currency === 'CNY' && locale === 'zh-CN') {
    return formatter.formatToParts(-amount)
      .map((part) => part.type === 'currency' ? part.value + '-' : part.value)
      .join('');
  }
  return formatter.format(amount);
}

export function formatSignedProfit(
  cents: number,
  currency: CurrencyCode = DEFAULT_CURRENCY,
  locale = 'zh-CN',
): string {
  const truncated = Math.trunc(cents);
  const sign = truncated > 0 ? '+' : truncated < 0 ? '-' : '';
  return sign + formatMoney(Math.abs(truncated), currency, locale);
}

export function normalizeAmountText(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim().replaceAll('，', ',');
  // Never silently turn a decimal comma such as "12,50" into 1250.
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text) ? text.replaceAll(',', '') : text;
}

export function toCents(normalizedText: string): number {
  const [wholePart = '0', fractionPart = ''] = normalizedText.split('.');
  const fractionFixed = `${fractionPart}00`.slice(0, 2);
  return Number(wholePart) * 100 + Number(fractionFixed);
}

export function centsToDecimalString(cents: number, currency: CurrencyCode = DEFAULT_CURRENCY): string {
  const truncated = Math.trunc(cents);
  const absCents = Math.abs(truncated);
  const whole = Math.floor(absCents / 100);
  const prefix = truncated < 0 ? '-' : '';
  if (currencyFractionDigits(currency) === 0 && absCents % 100 === 0) {
    return `${prefix}${whole}`;
  }
  const fraction = String(absCents % 100).padStart(2, '0');
  return `${prefix}${whole}.${fraction}`;
}
