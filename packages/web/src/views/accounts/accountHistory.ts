import {
  centsToDecimalString, csvEscape,
  type AccountHistoryItem, type AccountView, type CurrencyCode,
} from '@family-finance/shared';
import { t } from '../../i18n';
import { demoAwareLabel, holdingEventLabel, txTypeLabel } from '../../i18n/domain';

export const activityTypes = [
  'income', 'expense', 'transfer', 'adjustment',
  'buy_initial', 'buy_more', 'redeem_part', 'redeem_all', 'dividend',
] as const satisfies readonly AccountHistoryItem['type'][];

export function activityLabel(type: AccountHistoryItem['type']) {
  if (type === 'income' || type === 'expense') return txTypeLabel(type);
  if (type === 'adjustment' || type === 'transfer') return t(`accounts.${type}`);
  return holdingEventLabel(type);
}

export function filterActivity(
  items: readonly AccountHistoryItem[],
  filter: { from: string; to: string; type: AccountHistoryItem['type'] | '' },
) {
  // Keep balances from the full timeline, even when intervening rows are hidden.
  return items.filter(item =>
    (!filter.from || item.occurredOn >= filter.from)
    && (!filter.to || item.occurredOn <= filter.to)
    && (!filter.type || item.type === filter.type),
  );
}

function textCell(value: string | null | undefined) {
  const text = demoAwareLabel(value);
  // Neutralize spreadsheet formulas only in free text. Negative numbers stay numeric.
  return /^(?:[\t\n\r]|\s*[=+@＝＋＠－-])/.test(text) ? "'" + text : text;
}

export function accountHistoryCsv(
  account: Pick<AccountView, 'name' | 'ownerNickname'>,
  items: readonly AccountHistoryItem[],
  currency: CurrencyCode,
) {
  const amount = (cents: number) => centsToDecimalString(cents, currency);
  const headers = [
    t('common.date'), t('accounts.name'), t('accounts.owner'), t('ledger.colType'), t('accounts.related'),
    ...[t('accounts.change'), t('accounts.fee'), t('accounts.before'), t('accounts.after')]
      .map(label => `${label} (${currency})`),
    t('ledger.colNote'),
  ];
  const rows = items.map(item => [
    item.occurredOn, textCell(account.name), textCell(account.ownerNickname), activityLabel(item.type),
    textCell(item.holdingName ?? item.counterparty), amount(item.amountCents), amount(item.feeCents ?? 0),
    amount(item.beforeCents), amount(item.afterCents), textCell(item.note),
  ]);
  return '\uFEFF' + [headers, ...rows].map(row => row.map(csvEscape).join(',')).join('\r\n');
}
