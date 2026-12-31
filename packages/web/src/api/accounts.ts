import type { AccountHistoryItem, AccountListItem, AccountOption, AccountType, AccountView, LinkedHolding, WealthOverview } from '@family-finance/shared';
import { apiRequest } from './client';

export type { AccountHistoryItem, AccountView } from '@family-finance/shared';

const path = '/api/accounts';

export function fetchWealth(memberId?: string): Promise<WealthOverview> {
  const query = memberId ? '?memberId=' + encodeURIComponent(memberId) : '';
  return apiRequest(path + '/wealth' + query);
}

export function fetchAccounts(): Promise<{ today: string; items: AccountListItem[] }> {
  return apiRequest(path);
}

export function fetchAccountOptions(): Promise<{ items: AccountOption[] }> {
  return apiRequest(path + '/options');
}

export function fetchAccount(id: string): Promise<{
  today: string;
  account: AccountView;
  items: AccountHistoryItem[];
  linkedHoldings: LinkedHolding[];
}> {
  return apiRequest(path + '/' + encodeURIComponent(id));
}

function save(url: string, body: object, method: 'POST' | 'PATCH' = 'POST'): Promise<{ ok: true }> {
  return apiRequest(url, { method, body, suppressUnauthorizedHandler: true });
}

export function createAccount(payload: {
  name: string;
  type: AccountType;
  ownerUserId: string;
  openingAmount: string;
  openedOn: string;
}) {
  return save(path, payload);
}

export function updateAccount(id: string, payload: {
  version: number;
  name?: string;
  openedOn?: string;
  archived?: boolean;
}) {
  return save(path + '/' + encodeURIComponent(id), payload, 'PATCH');
}

interface DatedAmount {
  amount: string;
  occurredOn: string;
  note?: string;
}

export function adjustAccount(id: string, payload: DatedAmount & { version: number }) {
  return save(path + '/' + encodeURIComponent(id) + '/adjustments', payload);
}

export function transferAccounts(payload: DatedAmount & {
  fromAccountId: string;
  toAccountId: string;
  fromVersion: number;
  toVersion: number;
}) {
  return save(path + '/transfers', payload);
}
