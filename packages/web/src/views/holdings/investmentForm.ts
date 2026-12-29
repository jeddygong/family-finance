import {
  MESSAGES,
  investmentCashDelta,
  isInvestmentAccount,
  normalizeAmountText,
  toCents,
  usdToCnyCents,
  validateAmount,
  validateInvestmentFee,
  type AccountOption,
  type CurrencyCode,
  type HoldingEventType,
  type HoldingFundingDraft,
} from '@family-finance/shared';
import type { EnrichedHolding, EnrichedHoldingEvent } from '../../api/holdings';

export type FundingMode = 'account' | 'historical' | 'reinvest';

export function initialFundingMode(event?: EnrichedHoldingEvent | null): FundingMode {
  if (event?.reinvest) return 'reinvest';
  return event && !event.accountId ? 'historical' : 'account';
}

export function fundingPayload(
  mode: FundingMode, accountId: string | null, fee: string, defaultAccountId?: string | null,
): HoldingFundingDraft & { defaultAccountId?: string } {
  return {
    accountId: mode === 'account' ? accountId : null,
    ...(mode === 'historical' && defaultAccountId ? { defaultAccountId } : {}),
    ...(mode === 'reinvest' ? { reinvest: true } : { funding: mode, reinvest: false }),
    fee: fee.trim() || '0',
  };
}

export function cashAccounts(accounts: AccountOption[], ownerUserId: string) {
  return accounts.filter(item => item.ownerUserId === ownerUserId && isInvestmentAccount(item.type));
}

export type HoldingAccount = Pick<EnrichedHolding, 'defaultAccountId' | 'defaultAccountName' | 'defaultAccountArchived'>;

// A default can only suggest a new cash entry. An explicit selection stays visible
// for validation even when the transaction date moves before the account opened.
export function fundingAccountId(
  choice: string | null, options: AccountOption[], date: string, holding?: HoldingAccount,
) {
  if (choice || !date || !holding?.defaultAccountId || holding.defaultAccountArchived) return choice;
  return options.find(item => item.id === holding.defaultAccountId && item.openedOn <= date)?.id ?? null;
}

export function openingAfterDate(options: AccountOption[], date: string) {
  if (!date || !options.length || options.some(item => item.openedOn <= date)) return null;
  return options.map(item => item.openedOn).sort()[0]!;
}

export function fundingPreview(type: HoldingEventType, amount: string, fee: string, currency: CurrencyCode, usdCnyRate?: string) {
  const feeError = validateInvestmentFee(fee, currency);
  if (feeError || validateAmount(amount, currency)) return { feeError, cents: null };
  const convert = (value: string) => {
    const cents = toCents(normalizeAmountText(value));
    return usdCnyRate === undefined ? cents : usdToCnyCents(cents, usdCnyRate);
  };
  const amountCents = convert(amount);
  const feeCents = convert(fee);
  if (amountCents == null || feeCents == null) return { feeError, cents: null };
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
