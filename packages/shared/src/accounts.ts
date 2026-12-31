import type { CurrencyCode } from './constants';
import { addDays, addMonths } from './date';
import { computeHoldingReturns, investmentCashDelta } from './performance';
import type { HoldingEventRecord, HoldingRecord, TransactionRecord } from './types';

export const ACCOUNT_TYPES = ['bank', 'cash', 'wallet', 'credit', 'asset', 'loan'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export type AccountGroup = 'liquid' | 'other' | 'debt';

export interface AccountRecord {
  id: string;
  name: string;
  type: AccountType;
  ownerUserId: string;
  /** Opening principal is unsigned, including loans and credit cards. */
  openingCents: number;
  openedOn: string;
  archivedAt: string | null;
  version: number;
}

export interface AccountView extends AccountRecord {
  /** Negative balances are amounts owed, including overdrafts. */
  balanceCents: number;
  ownerNickname: string;
  canEdit: boolean;
}

export interface AccountListItem extends AccountView {
  /** Open holdings in household currency. Excluded from the spendable balance. */
  linkedMarketCents: number;
}

/** Display only. The market value is already included in household assets. */
export interface LinkedHolding {
  id: string;
  name: string;
  institutionName: string;
  marketCents: number;
  cumulativeGainCents: number;
}

export function sumLinkedMarketCents(holdings: readonly LinkedHolding[]): number {
  return holdings.reduce((sum, holding) => sum + holding.marketCents, 0);
}

export type AccountOption = Pick<AccountView, 'id' | 'name' | 'type' | 'ownerUserId' | 'ownerNickname' | 'openedOn'>;

export function isInvestmentAccount(type: AccountType) {
  return type === 'bank' || type === 'cash' || type === 'wallet';
}

export interface AccountMovement {
  id: string;
  type: 'transfer' | 'adjustment';
  fromAccountId: string | null;
  toAccountId: string;
  /** Positive for transfers. Adjustments are signed changes to net worth. */
  amountCents: number;
  occurredOn: string;
  note: string;
  createdBy: string;
  createdAt: string;
}

export interface AccountHistoryItem {
  id: string;
  type: AccountMovement['type'] | TransactionRecord['type'] | Exclude<HoldingEventRecord['type'], 'valuation'>;
  beforeCents: number;
  afterCents: number;
  holdingId?: string;
  holdingName?: string;
  feeCents?: number;
  amountCents: number;
  occurredOn: string;
  note: string;
  counterparty: string | null;
}

export interface WealthPoint {
  date: string;
  totalAssetsCents: number;
  liquidCents: number;
  otherAssetsCents: number;
  holdingsCents: number;
  liabilitiesCents: number;
  netWorthCents: number;
}

export interface WealthOverview {
  today: string;
  updatedAt: string;
  current: WealthPoint;
  history: WealthPoint[];
  accounts: AccountView[];
}

export function isDebtType(type: AccountType): boolean {
  return type === 'credit' || type === 'loan';
}

export function accountGroup({ type, balanceCents }: Pick<AccountView, 'type' | 'balanceCents'>): AccountGroup {
  if (balanceCents < 0 || (balanceCents === 0 && isDebtType(type))) return 'debt';
  return type === 'asset' ? 'other' : 'liquid';
}

type LinkedTransaction = Pick<TransactionRecord,
  'accountId' | 'type' | 'amountCents' | 'occurredOn' | 'deletedAt'
>;

/** A projection of a live holding event, never a duplicate ledger entry. */
type InvestmentEntry = Pick<HoldingEventRecord,
  'id' | 'holdingId' | 'type' | 'amountCents' | 'feeCents' | 'accountId' | 'reinvest' | 'occurredOn' | 'createdAt' | 'seq'
> & { holdingName: string };

function transactionDelta(entry: LinkedTransaction): number {
  return entry.type === 'income' ? entry.amountCents : -entry.amountCents;
}

export function buildAccountHistory(
  id: string,
  accounts: readonly Pick<AccountRecord, 'id' | 'name' | 'type' | 'openingCents' | 'openedOn'>[],
  movements: readonly AccountMovement[],
  transactions: readonly (LinkedTransaction & Pick<TransactionRecord, 'id' | 'note' | 'createdAt'>)[],
  investmentEvents: readonly InvestmentEntry[] = [],
  today?: string,
): AccountHistoryItem[] {
  const account = accounts.find(item => item.id === id);
  if (!account) return [];
  const names = new Map(accounts.map((account) => [account.id, account.name]));
  const items: (Omit<AccountHistoryItem, 'beforeCents' | 'afterCents'> & { createdAt: string; seq?: number })[] = [];
  for (const { fromAccountId, toAccountId, amountCents, ...entry } of movements) {
    if (fromAccountId !== id && toAccountId !== id) continue;
    const outgoing = fromAccountId === id;
    const peer = outgoing ? toAccountId : fromAccountId;
    items.push({
      id: entry.id, type: entry.type, occurredOn: entry.occurredOn, createdAt: entry.createdAt,
      note: entry.note, counterparty: peer ? names.get(peer) ?? null : null,
      amountCents: outgoing ? -amountCents : amountCents,
    });
  }
  for (const entry of transactions) {
    if (entry.accountId !== id || entry.deletedAt) continue;
    items.push({
      id: entry.id, type: entry.type, occurredOn: entry.occurredOn, createdAt: entry.createdAt,
      note: entry.note, counterparty: null, amountCents: transactionDelta(entry),
    });
  }
  for (const event of investmentEvents) {
    if (event.accountId !== id || event.type === 'valuation' || event.reinvest) continue;
    items.push({
      id: event.id, type: event.type, holdingId: event.holdingId, holdingName: event.holdingName,
      occurredOn: event.occurredOn, createdAt: event.createdAt, seq: event.seq, note: '', counterparty: null,
      amountCents: investmentCashDelta(event), feeCents: event.feeCents ?? 0,
    });
  }
  let balance = (isDebtType(account.type) ? -1 : 1) * account.openingCents;
  return items
    // Match the balance as of the household's current day, even after a time zone change.
    .filter(item => item.occurredOn >= account.openedOn && (!today || item.occurredOn <= today))
    .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.createdAt.localeCompare(b.createdAt)
      || (a.seq ?? 0) - (b.seq ?? 0) || a.id.localeCompare(b.id))
    .map(({ createdAt, seq, ...item }) => {
      const beforeCents = balance;
      balance += item.amountCents;
      return { ...item, beforeCents, afterCents: balance };
    })
    .reverse();
}

type WealthInput = {
  today: string;
  currency: CurrencyCode;
  memberId?: string | null;
  accounts: readonly AccountRecord[];
  movements: readonly AccountMovement[];
  transactions: readonly LinkedTransaction[];
} & ({
  holdings: readonly {
    holding: Pick<HoldingRecord, 'ownerUserId'> & Partial<Pick<HoldingRecord, 'deletedAt' | 'type' | 'currency'>>;
    events: readonly HoldingEventRecord[];
  }[];
  investmentEvents?: never;
} | {
  // Account-only queries omit the entire valuation history.
  holdings?: never;
  investmentEvents: readonly InvestmentEntry[];
});

/**
 * Rebuild month-end balances in family calendar dates. Backdated edits and
 * restores affect all subsequent snapshots without a second mutable ledger.
 * Archived accounts keep their history. Unlinked cash flow never creates cash.
 */
export function computeWealth({
  today, currency, memberId, accounts, movements, transactions, holdings, investmentEvents,
}: WealthInput) {
  const owned = (record: { ownerUserId: string }) => !memberId || record.ownerUserId === memberId;
  const selected = new Map(accounts.filter(owned).map((account) => [account.id, account]));
  const months = new Map<string, { accounts: Map<string, number>; holdings: number }>();
  const currentMonth = today.slice(0, 7);
  let firstMonth = currentMonth;
  function bucket(date: string) {
    const month = date.slice(0, 7);
    if (month < firstMonth) firstMonth = month;
    let value = months.get(month);
    if (!value) {
      value = { accounts: new Map(), holdings: 0 };
      months.set(month, value);
    }
    return value;
  }

  function change(id: string, date: string, delta: number) {
    const account = selected.get(id);
    if (!account || date < account.openedOn || date > today) return;
    const changes = bucket(date).accounts;
    changes.set(id, (changes.get(id) ?? 0) + delta);
  }

  for (const account of selected.values()) {
    const sign = isDebtType(account.type) ? -1 : 1;
    change(account.id, account.openedOn, sign * account.openingCents);
  }
  for (const entry of transactions) {
    if (!entry.deletedAt && entry.accountId) {
      change(entry.accountId, entry.occurredOn, transactionDelta(entry));
    }
  }
  for (const entry of movements) {
    if (entry.fromAccountId) change(entry.fromAccountId, entry.occurredOn, -entry.amountCents);
    change(entry.toAccountId, entry.occurredOn, entry.amountCents);
  }
  for (const event of investmentEvents ?? []) {
    if (event.accountId) change(event.accountId, event.occurredOn, investmentCashDelta(event));
  }
  for (const { holding, events } of holdings ?? []) {
    if (!owned(holding) || holding.deletedAt) continue;
    for (const event of events) {
      if (!event.deletedAt && event.accountId) change(event.accountId, event.occurredOn, investmentCashDelta(event));
    }
    let previous = 0;
    const holdingCurrency = holding.currency ?? (holding.type === 'usd_wealth' ? 'USD' : currency);
    for (const point of computeHoldingReturns(events, currency, holdingCurrency)) {
      if (point.date > today) break;
      bucket(point.date).holdings += point.marketCents - previous;
      previous = point.marketCents;
    }
  }

  const balances = new Map<string, number>();
  const history: WealthPoint[] = [];
  let holdingsCents = 0;
  let liquidCents = 0;
  let otherAssetsCents = 0;
  let liabilitiesCents = 0;
  for (let month = firstMonth; month <= currentMonth; month = addMonths(month, 1)) {
    const changes = months.get(month);
    holdingsCents += changes?.holdings ?? 0;
    for (const [id, delta] of changes?.accounts ?? []) {
      const before = balances.get(id) ?? 0;
      const after = before + delta;
      balances.set(id, after);
      // A single account can cross zero between snapshots.
      liabilitiesCents += Math.max(0, -after) - Math.max(0, -before);
      const assetChange = Math.max(0, after) - Math.max(0, before);
      if (selected.get(id)!.type === 'asset') otherAssetsCents += assetChange;
      else liquidCents += assetChange;
    }
    const totalAssetsCents = liquidCents + otherAssetsCents + holdingsCents;
    history.push({
      date: month === currentMonth ? today : addDays(addMonths(month, 1) + '-01', -1),
      totalAssetsCents, liquidCents, otherAssetsCents, holdingsCents,
      liabilitiesCents, netWorthCents: totalAssetsCents - liabilitiesCents,
    });
  }
  return { balances, current: history.at(-1)!, history };
}
