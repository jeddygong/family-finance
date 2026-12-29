import {
  MESSAGES,
  investmentCashDelta,
  isInvestmentAccount,
  normalizeAmountText,
  toCents,
  validateAmount,
  validateInvestmentFee,
  type AccountOption,
  type CurrencyCode,
  type HoldingEventType,
  type HoldingFundingDraft,
} from '@family-finance/shared';
import type { EnrichedHoldingEvent } from '../../api/holdings';

export type FundingMode = 'account' | 'historical' | 'reinvest';

export function initialFundingMode(event?: EnrichedHoldingEvent | null): FundingMode {
  if (event?.reinvest) return 'reinvest';
  return event && !event.accountId ? 'historical' : 'account';
}

export function fundingPayload(mode: FundingMode, accountId: string | null, fee: string): HoldingFundingDraft {
  return {
    accountId: mode === 'account' ? accountId : null,
    ...(mode === 'reinvest' ? { reinvest: true } : { funding: mode, reinvest: false }),
    fee: fee.trim() || '0',
  };
}

export function cashAccounts(accounts: AccountOption[], ownerUserId: string) {
  return accounts.filter(item => item.ownerUserId === ownerUserId && isInvestmentAccount(item.type));
}

export function fundingPreview(type: HoldingEventType, amount: string, fee: string, currency: CurrencyCode) {
  const feeError = validateInvestmentFee(fee, currency);
  if (feeError || validateAmount(amount, currency)) return { feeError, cents: null };
  const amountCents = toCents(normalizeAmountText(amount));
  const feeCents = toCents(normalizeAmountText(fee));
  // Reinvestment uses the same net proceeds as a cash dividend.
  const net = investmentCashDelta({ type, amountCents, feeCents });
  if (type !== 'buy_initial' && type !== 'buy_more' && net <= 0) {
    return { feeError: MESSAGES.feeExceedsProceeds, cents: null };
  }
  return { feeError, cents: Math.abs(net) };
}

export function accountReversals(events: EnrichedHoldingEvent[]) {
  const changes = new Map<string, { name: string; cents: number }>();
  for (const event of events) {
    if (!event.accountId || event.deletedAt) continue;
    const balance = changes.get(event.accountId) ?? { name: event.accountName ?? '', cents: 0 };
    balance.cents -= investmentCashDelta(event);
    changes.set(event.accountId, balance);
  }
  return Array.from(changes.values());
}
