import {
  normalizeAmountText,
  toCents,
  validateValuationAmount,
  type AccountGroup,
  type AccountView,
  type CurrencyCode,
} from '@family-finance/shared';

export type AccountAction = 'create' | 'rename' | 'adjust' | 'transfer';
export type AccountFilter = 'all' | AccountGroup | 'archived';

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
