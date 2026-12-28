import { describe, expect, it } from 'vitest';
import {
  CURRENCY_CODES,
  centsToDecimalString,
  currencyFractionDigits,
  formatMoney,
  formatSignedProfit,
  normalizeAmountText,
  toCents,
} from '../src/index';

describe('money utilities', () => {
  it('uses the same precision for display and editing on all supported currencies', () => {
    for (const currency of CURRENCY_CODES) {
      const whole = ['JPY', 'KRW', 'VND'].includes(currency);
      const cents = whole ? 1200 : 1250;
      const amount = centsToDecimalString(cents, currency);
      expect(currencyFractionDigits(currency), currency).toBe(whole ? 0 : 2);
      expect(amount, currency).toBe(whole ? '12' : '12.50');
      expect(formatMoney(cents, currency, 'en'), currency).toContain(amount);
      expect(toCents(amount), currency).toBe(cents);
    }
  });

  it('uses the same storage scale for all currencies and preserves signs', () => {
    expect(formatMoney(128050, 'USD', 'en')).toBe('$1,280.50');
    expect(formatSignedProfit(-128050, 'GBP', 'en')).toBe('-£1,280.50');
    expect(formatMoney(128000, 'JPY', 'en')).toBe('¥1,280');
    expect(centsToDecimalString(128000, 'JPY')).toBe('1280');
    expect(centsToDecimalString(128000, 'USD')).toBe('1280.00');
    expect(toCents(centsToDecimalString(128000, 'KRW'))).toBe(128000);
  });

  it('formats standard ledger amounts and negative balances per v1 T2', () => {
    expect(formatMoney(0)).toBe('¥0.00');
    expect(formatMoney(2800)).toBe('¥28.00');
    expect(formatMoney(-2800)).toBe('¥-28.00');
    expect(formatMoney(128050)).toBe('¥1,280.50');
    expect(formatMoney(9_999_999_999)).toBe('¥99,999,999.99');
  });

  it('formats holding cumulative gain with explicit sign per section 5.5', () => {
    expect(formatSignedProfit(0)).toBe('¥0.00');
    expect(formatSignedProfit(5000)).toBe('+¥50.00');
    expect(formatSignedProfit(-1200)).toBe('-¥12.00');
    expect(formatSignedProfit(128050)).toBe('+¥1,280.50');
  });

  it('normalizes commas and whitespace without rounding decimals', () => {
    expect(normalizeAmountText('  1,280.50 ')).toBe('1280.50');
    expect(normalizeAmountText('1，000.123')).toBe('1000.123');
    expect(normalizeAmountText(null)).toBe('');
  });

  it('converts decimal strings to exact integer cents without float drift', () => {
    expect(toCents('12')).toBe(1200);
    expect(toCents('12.5')).toBe(1250);
    expect(toCents('19.99')).toBe(1999);
    expect(toCents('0.01')).toBe(1);
    expect(toCents('99999999.99')).toBe(9_999_999_999);
  });

  it('converts integer cents back to fixed two-decimal strings', () => {
    expect(centsToDecimalString(0)).toBe('0.00');
    expect(centsToDecimalString(5)).toBe('0.05');
    expect(centsToDecimalString(1250)).toBe('12.50');
    expect(centsToDecimalString(-2800)).toBe('-28.00');
  });
});
