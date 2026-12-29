import { describe, expect, it } from 'vitest';
import { parseCsvRows, type AccountHistoryItem } from '@family-finance/shared';
import { setLocale } from '../src/i18n';
import { accountHistoryCsv, filterActivity } from '../src/views/accounts/accountHistory';

const purchase: AccountHistoryItem = {
  id: 'purchase', occurredOn: '2026-05-01', type: 'buy_initial',
  holdingId: 'fund', holdingName: 'Index "A", USD',
  beforeCents: 20000, amountCents: -10150, feeCents: 150, afterCents: 9850,
  note: '', counterparty: null,
};
const income: AccountHistoryItem = {
  id: 'pay', occurredOn: '2026-05-02', type: 'income',
  beforeCents: 9850, amountCents: 5000, afterCents: 14850, note: '', counterparty: null,
};
const payout: AccountHistoryItem = {
  ...purchase, id: 'dividend', occurredOn: '2026-05-03', type: 'dividend',
  beforeCents: 14850, amountCents: 120, feeCents: 10, afterCents: 14970,
};

describe('account history', () => {
  it('filters inclusive dates and type without changing intervening balances', () => {
    const items = [payout, income, purchase];
    const matches = filterActivity(items, { from: '2026-05-02', to: '2026-05-03', type: '' });
    expect(matches).toEqual([payout, income]);
    expect(filterActivity(items, { from: '', to: '', type: 'dividend' })).toEqual([payout]);
    expect(filterActivity(items, { from: '2026-05-02', to: '', type: 'buy_initial' })).toEqual([]);
    expect(filterActivity(items, { from: '', to: '2026-05-01', type: '' })).toEqual([purchase]);
  });

  it('exports the exact signed cash movements with the fee and balances separately', () => {
    setLocale('en');
    const rows = parseCsvRows(accountHistoryCsv({ name: 'Bank', ownerNickname: 'CJ' }, [purchase], 'USD'));
    expect(rows[0]).toContain('Net change (USD)');
    expect(rows[1]).toEqual([
      '2026-05-01', 'Bank', 'CJ', 'Initial purchase', 'Index "A", USD',
      '-101.50', '1.50', '200.00', '98.50', '',
    ]);
  });

  it('localizes headings, preserves whole yen and neutralizes spreadsheet formulas in free text', () => {
    setLocale('zh-CN');
    const row = { ...income, beforeCents: 0, afterCents: 5000, note: '\t+SUM(A1)' };
    const rows = parseCsvRows(accountHistoryCsv(
      { name: '=1+2', ownerNickname: ' @name' },
      [row, { ...purchase, holdingName: '-12' }, { ...row, type: 'transfer', counterparty: '＝5' }],
      'JPY',
    ));
    expect(rows[0]).toContain('交易后余额 (JPY)');
    expect(rows[1]).toEqual([
      '2026-05-02', "'=1+2", "' @name", '收入', '', '50', '0', '0', '50', "'\t+SUM(A1)",
    ]);
    expect(rows[2]?.[4]).toBe("'-12");
    expect(rows[3]?.[4]).toBe("'＝5");
  });
});
