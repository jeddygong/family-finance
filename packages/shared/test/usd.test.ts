import { describe, expect, it } from 'vitest';
import { isUsdCnyRate, MAX_CENTS, settlementAmounts, usdToCnyCents } from '../src';

describe('USD to CNY settlement', () => {
  it('rounds half a fen up and keeps eight rate decimals even for large USD amounts', () => {
    expect(usdToCnyCents(1, '7.49999999')).toBe(7);
    expect(usdToCnyCents(1, '7.50000000')).toBe(8);
    expect(usdToCnyCents(1_000_000_000, '7.12345678')).toBe(7_123_456_780);
    expect(usdToCnyCents(0, '7.2')).toBe(0);
    expect(usdToCnyCents(MAX_CENTS, '7')).toBeNull();
    expect(usdToCnyCents(1, '0.3')).toBeNull();
  });

  it('preserves gross amount, fee and transaction-specific rate independently of CNY', () => {
    expect(settlementAmounts('1,000.00', '2', ' 7.20 ')).toEqual({
      amountCents: 720000, feeCents: 1440, usdCnyRate: '7.20', usdAmountCents: 100000, usdFeeCents: 200,
    });
    for (const rate of ['', '0', '7,2', 'NaN', '7e2', '-1', '7.123456789']) {
      expect(isUsdCnyRate(rate)).toBe(false);
      expect(usdToCnyCents(100, rate)).toBeNull();
    }
  });
});
