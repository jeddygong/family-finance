import { describe, expect, it } from 'vitest';
import { adjustmentCents, closingBalance } from '../src/views/accounts/accountForm';

describe('reconciling an account by statement date', () => {
  const today = '2026-05-07';
  const bank = { type: 'bank', openingCents: 10000, balanceCents: 22000 } as const;
  const history = [
    { occurredOn: today, afterCents: 22000 },
    { occurredOn: '2026-05-03', afterCents: 18000 },
    { occurredOn: '2026-05-03', afterCents: 15000 },
  ];

  it('uses the final transaction of the selected day and carries its balance to inactive dates', () => {
    expect(closingBalance(bank, history, '2026-05-01', today, 'USD').balanceCents).toBe(10000);
    for (const day of ['2026-05-03', '2026-05-04']) {
      const recorded = closingBalance(bank, history, day, today, 'USD');
      expect(recorded).toEqual({ balanceCents: 18000, amount: '180.00', owed: false });
      expect(adjustmentCents(recorded, recorded.amount, recorded.owed, 'USD')).toBe(0);
      const delta = adjustmentCents(recorded, '160.50', false, 'USD');
      expect(delta).toBe(-1950);
      expect(bank.balanceCents + delta!).toBe(20050);
    }
    expect(closingBalance(bank, history, today, today, 'USD').balanceCents).toBe(bank.balanceCents);
  });

  it('keeps debts signed, including opening debt and a subsequent crossing through zero', () => {
    const card = { type: 'credit', openingCents: 9000, balanceCents: 100 } as const;
    const rows = [
      { occurredOn: today, afterCents: 100 },
      { occurredOn: '2026-05-05', afterCents: 0 },
      { occurredOn: '2026-05-04', afterCents: -7000 },
    ];
    expect(closingBalance(card, rows, '2026-05-03', today, 'JPY'))
      .toEqual({ balanceCents: -9000, amount: '90', owed: true });
    const recorded = closingBalance(card, rows, '2026-05-04', today, 'JPY');
    expect(adjustmentCents(recorded, '72', true, 'JPY')).toBe(-200);
    expect(adjustmentCents(recorded, '10', false, 'JPY')).toBe(8000);
    expect(closingBalance(card, rows, '2026-05-05', today, 'JPY').owed).toBe(true);
    expect(closingBalance(card, rows, today, today, 'JPY').owed).toBe(false);
  });
});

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
