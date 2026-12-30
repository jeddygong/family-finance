import { describe, expect, it } from 'vitest';
import { MESSAGES, type AccountOption } from '@family-finance/shared';
import type { EnrichedHoldingEvent } from '../src/api/holdings';
import {
  accountReversals, cashAccounts, fundingAccountId, fundingPayload, fundingPreview, initialFundingMode,
  openingAfterDate, purchaseBalance,
} from '../src/views/holdings/investmentForm';

const event: EnrichedHoldingEvent = {
  id: 'event', holdingId: 'fund', type: 'buy_initial', amountCents: 10000, feeCents: 25,
  quantity: null, unitPrice: null, occurredOn: '2026-04-01', seq: 1, version: 1,
  createdBy: 'user', createdByNickname: 'Alex', createdByStatus: 'active',
  createdAt: '2026-04-01', updatedAt: '2026-04-01', canEdit: true,
};
const bank: AccountOption = {
  id: 'bank', name: 'Bank', ownerUserId: 'user', ownerNickname: 'Alex', openedOn: '2026-03-01', type: 'bank',
};
const wallet: AccountOption = { ...bank, id: 'wallet', openedOn: '2026-04-01', type: 'wallet' };

describe('investment funding forms', () => {
  it('previews USD cash flows as separately rounded CNY amounts and waits for a valid rate', () => {
    expect(fundingPreview('buy_initial', '1000', '2', 'CNY', '7.2').cents).toBe(721440);
    expect(fundingPreview('buy_more', '100.01', '0.01', 'CNY', '7.5').cents).toBe(75016);
    expect(fundingPreview('redeem_part', '10', '0.50', 'CNY', '7.1').cents).toBe(6745);
    expect(fundingPreview('dividend', '10', '0.50', 'CNY', '').cents).toBeNull();
    expect(fundingPreview('buy_initial', '100', '', 'CNY', '0').cents).toBeNull();
    expect(fundingPreview('buy_initial', '100', '', 'CNY').cents).toBe(10000);
  });

  it('validates foreign principal/fee in the entry currency and converts to household precision', () => {
    expect(fundingPreview('buy_initial', '100.50', '0.50', 'JPY', '160', 'EUR').cents).toBe(1616000);
    expect(fundingPreview('buy_initial', '1000.5', '', 'CNY', '0.048', 'JPY').cents).toBeNull();
    expect(fundingPreview('buy_initial', '1000', '10', 'CNY', '0.048', 'JPY').cents).toBe(4848);
  });

  it('defaults only new positions to existing holdings and preserves the original mode on edit', () => {
    expect(initialFundingMode('buy_initial')).toBe('historical');
    for (const type of ['buy_more', 'dividend', 'redeem_part', 'redeem_all'] as const) {
      expect(initialFundingMode(type)).toBe('account');
    }
    expect(initialFundingMode('buy_initial', event)).toBe('historical');
    expect(initialFundingMode('buy_initial', { ...event, accountId: 'bank' })).toBe('account');
    expect(initialFundingMode('dividend', { ...event, type: 'dividend', reinvest: true })).toBe('reinvest');
    expect(fundingPayload('historical', 'bank', '0.20')).toEqual({
      funding: 'historical', accountId: null, fee: '0.20', reinvest: false,
    });
    expect(fundingPayload('reinvest', 'bank', '')).toEqual({ accountId: null, reinvest: true, fee: '0' });
    expect(fundingPayload('account', 'bank', '')).toEqual({
      funding: 'account', accountId: 'bank', fee: '0', reinvest: false,
    });
  });

  it('warns only below zero, including fees and converted payments', () => {
    const detail = {
      today: '2026-04-03', account: { ...bank, openingCents: 0, balanceCents: 10000 }, items: [],
    };
    const paid = fundingPreview('buy_initial', '100', '0.01', 'CNY').cents!;
    expect(purchaseBalance(detail, detail.today, paid, 'CNY')).toEqual({
      beforeCents: 10000, afterCents: -1, currentCents: -1, insufficient: true,
    });
    expect(purchaseBalance(detail, detail.today, 10000, 'CNY').insufficient).toBe(false);
    const converted = fundingPreview('buy_more', '15', '', 'CNY', '7').cents!;
    expect(purchaseBalance(detail, detail.today, converted, 'CNY').afterCents).toBe(-500);
  });

  it('checks both the purchase date and today for backdated debits', () => {
    const detail = {
      today: '2026-04-03', account: { ...bank, openingCents: 0, balanceCents: 20000 },
      items: [
        { id: 'expense', occurredOn: '2026-04-03', beforeCents: 30000, afterCents: 20000 },
        { id: 'income', occurredOn: '2026-04-02', beforeCents: 0, afterCents: 30000 },
      ],
    };
    expect(purchaseBalance(detail, '2026-04-01', 10000, 'CNY')).toEqual({
      beforeCents: 0, afterCents: -10000, currentCents: 10000, insufficient: true,
    });
    expect(purchaseBalance(detail, '2026-04-02', 25000, 'CNY')).toEqual({
      beforeCents: 30000, afterCents: 5000, currentCents: -5000, insufficient: true,
    });
  });

  it('reverses an edited debit only where and when it was already included', () => {
    const detail = {
      today: '2026-04-03', account: { ...bank, openingCents: 10025, balanceCents: 0 },
      items: [{ id: event.id, holdingId: event.holdingId, occurredOn: event.occurredOn, beforeCents: 10025, afterCents: 0 }],
    };
    const edit = { ...event, accountId: bank.id };
    for (const day of ['2026-03-31', event.occurredOn, detail.today]) {
      expect(purchaseBalance(detail, day, 10025, 'CNY', edit)).toEqual({
        beforeCents: 10025, afterCents: 0, currentCents: 0, insufficient: false,
      });
    }
    expect(purchaseBalance(detail, detail.today, 10025, 'CNY', { ...edit, accountId: wallet.id }).afterCents).toBe(-10025);
  });

  it('does not use later deposits to cover an earlier purchase edited on the same date', () => {
    const detail = {
      today: event.occurredOn, account: { ...bank, openingCents: 10025, balanceCents: 20000 },
      items: [
        { id: 'income', occurredOn: event.occurredOn, beforeCents: 0, afterCents: 20000 },
        { id: event.id, holdingId: event.holdingId, occurredOn: event.occurredOn, beforeCents: 10025, afterCents: 0 },
      ],
    };
    expect(purchaseBalance(detail, detail.today, 11025, 'CNY', { ...event, accountId: bank.id })).toEqual({
      beforeCents: 10025, afterCents: -1000, currentCents: 19000, insufficient: true,
    });
  });

  it('shows only the owner’s bank accounts, wallets and cash', () => {
    const options = cashAccounts([
      bank, { ...bank, type: 'wallet' }, { ...bank, type: 'cash' }, { ...bank, type: 'credit' },
      { ...bank, type: 'loan' }, { ...bank, type: 'asset' }, { ...bank, ownerUserId: 'other' },
    ], 'user');
    expect(options.map(item => item.type)).toEqual(['bank', 'wallet', 'cash']);
  });

  it('offers a backfill only before every available account opens, not on the opening date', () => {
    expect(openingAfterDate([wallet, bank], '2026-02-28')).toBe('2026-03-01');
    expect(openingAfterDate([wallet, bank], '2026-03-01')).toBeNull();
    expect(openingAfterDate([], '2026-01-01')).toBeNull();
    expect(openingAfterDate([bank], '')).toBeNull();
  });

  it('keeps a historical default separate from settlement when toggling between modes', () => {
    expect(fundingPayload('historical', 'bank', '0.20', 'wallet')).toEqual({
      funding: 'historical', defaultAccountId: 'wallet', accountId: null, fee: '0.20', reinvest: false,
    });
    expect(fundingPayload('account', 'bank', '', 'wallet')).toEqual({
      funding: 'account', accountId: 'bank', fee: '0', reinvest: false,
    });
    expect(fundingPayload('reinvest', 'bank', '', 'wallet')).toEqual({
      accountId: null, reinvest: true, fee: '0',
    });
    expect(fundingPayload('historical', null, '', null)).not.toHaveProperty('defaultAccountId');
  });

  it('prefills only valid defaults and never picks a substitute account', () => {
    const options = [bank, wallet];
    const holding = { defaultAccountId: 'wallet' };
    expect(fundingAccountId(null, options, '2026-03-31', holding)).toBeNull();
    expect(fundingAccountId(null, options, '2026-04-01', holding)).toBe('wallet');
    expect(fundingAccountId(null, options, '2026-04-02', { ...holding, defaultAccountArchived: true })).toBeNull();
    expect(fundingAccountId(null, [bank], '2026-04-02', holding)).toBeNull();
    expect(fundingAccountId(null, cashAccounts(options, 'other'), '2026-04-02', holding)).toBeNull();
    expect(fundingAccountId(null, options, '2026-04-02', {})).toBeNull();
    expect(fundingAccountId(null, options, '2026-04-02')).toBeNull();
  });

  it('retains explicit selections for validation and lets users clear a default in the undated editor', () => {
    const holding = { defaultAccountId: 'bank' };
    expect(fundingAccountId('wallet', [bank, wallet], '2026-04-02', holding)).toBe('wallet');
    expect(fundingAccountId('wallet', [bank, wallet], '2026-03-01', holding)).toBe('wallet');
    expect(fundingAccountId('old', [bank], '2026-04-01')).toBe('old');
    expect(fundingAccountId(null, [bank], '', holding)).toBeNull();
  });

  it('previews the net amount at household precision, rejecting invalid fees', () => {
    expect(fundingPreview('buy_initial', '1,234.56', '0.11', 'CNY').cents).toBe(123467);
    expect(fundingPreview('buy_more', '2', '', 'USD').cents).toBe(200);
    expect(fundingPreview('redeem_part', '1.00', '0.99', 'USD').cents).toBe(1);
    expect(fundingPreview('redeem_all', '1', '1', 'USD').feeError).toBe(MESSAGES.feeExceedsProceeds);
    expect(fundingPreview('dividend', '200', '20', 'JPY').cents).toBe(18000);
    expect(fundingPreview('dividend', '200', '0.1', 'JPY').feeError).toBe(MESSAGES.amountWhole);
    expect(fundingPreview('buy_more', '20', '-0.2', 'USD').cents).toBeNull();
  });

  it('groups the deletion impact by account and ignores unlinked events and prior deletions', () => {
    const purchase = { ...event, accountId: 'a', accountName: 'Bank' };
    expect(accountReversals([
      event, purchase, { ...purchase, type: 'redeem_part', amountCents: 5000 },
      { ...purchase, type: 'dividend', accountId: 'b', accountName: 'Wallet', amountCents: 450 },
      { ...purchase, deletedAt: '2026-04-02' },
    ])).toEqual([{ name: 'Bank', cents: 5050 }, { name: 'Wallet', cents: -425 }]);
  });
});
