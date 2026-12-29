import { describe, expect, it } from 'vitest';
import { adjustmentCents } from '../src/views/accounts/accountForm';

describe('setting an account balance', () => {
  it('converts target balances to signed changes without floating point rounding', () => {
    expect(adjustmentCents({ balanceCents: 123456 }, '1,234.55', false, 'USD')).toBe(-1);
    expect(adjustmentCents({ balanceCents: -10000 }, '40.05', true, 'CNY')).toBe(5995);
    expect(adjustmentCents({ balanceCents: 1400 }, '1.50', true, 'EUR')).toBe(-1550);
    expect(adjustmentCents({ balanceCents: -1400 }, '0', true, 'JPY')).toBe(1400);
  });

  it('rejects invalid targets and respects the household currency precision', () => {
    const account = { balanceCents: 100 };
    expect(adjustmentCents(account, '8.50', false, 'JPY')).toBeNull();
    expect(adjustmentCents(account, '8', false, 'JPY')).toBe(700);
    for (const input of ['', '-100', '2,5', '120.234']) {
      expect(adjustmentCents(account, input, true, 'USD')).toBeNull();
    }
  });
});
