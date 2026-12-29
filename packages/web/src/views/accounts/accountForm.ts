import {
  centsToDecimalString,
  isDebtType,
  normalizeAmountText,
  toCents,
  validateValuationAmount,
  type AccountGroup,
  type AccountHistoryItem,
  type AccountView,
  type CurrencyCode,
} from '@family-finance/shared';

export type AccountAction = 'create' | 'rename' | 'adjust' | 'transfer';
export type AccountFilter = 'all' | AccountGroup | 'archived';

/** History is newest first, so the first matching row includes all changes on that day. */
export function closingBalance(
  account: Pick<AccountView, 'balanceCents' | 'openingCents' | 'type'>,
  history: readonly Pick<AccountHistoryItem, 'occurredOn' | 'afterCents'>[],
  day: string,
  today: string,
  currency: CurrencyCode,
) {
  const debt = isDebtType(account.type);
  const openingCents = debt ? -account.openingCents : account.openingCents;
  const balanceCents = day === today
    ? account.balanceCents
    : history.find(item => item.occurredOn <= day)?.afterCents ?? openingCents;
  return {
    balanceCents,
    amount: centsToDecimalString(Math.abs(balanceCents), currency),
    owed: balanceCents < 0 || (balanceCents === 0 && debt),
  };
}

/** The form accepts a new absolute balance. Only the signed difference is saved. */
export function adjustmentCents(
  account: Pick<AccountView, 'balanceCents'>,
  amount: string,
  owed: boolean,
  currency: CurrencyCode,
): number | null {
  if (validateValuationAmount(amount, currency)) return null;
  const target = toCents(normalizeAmountText(amount));
  return (owed ? -target : target) - account.balanceCents;
}
