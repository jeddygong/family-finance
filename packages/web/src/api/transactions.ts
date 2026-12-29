import type {
  ExpenseBreakdown,
  MemberStatus,
  TotalsSummary,
  TransactionType,
} from '@family-finance/shared';
import { apiRequest } from './client';

export interface EnrichedTransaction {
  id: string;
  type: TransactionType;
  amountCents: number;
  categoryId: string;
  categoryName: string;
  accountId?: string | null;
  accountName?: string | null;
  occurredOn: string;
  occurredAt: string;
  note: string;
  createdBy: string;
  createdByNickname: string;
  createdByStatus: MemberStatus;
  updatedBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
}

export interface DayTransactionsResponse {
  date: string;
  today: string;
  totals: TotalsSummary;
  items: EnrichedTransaction[];
}

export interface MonthTransactionsResponse {
  items?: EnrichedTransaction[];
  month: string;
  today: string;
  totals: TotalsSummary;
  expenseBreakdown: ExpenseBreakdown;
  activeDates: string[];
}

export function fetchRecentTransactions(memberId?: string): Promise<{ today: string; items: EnrichedTransaction[] }> {
  const query = memberId ? '?memberId=' + encodeURIComponent(memberId) : '';
  return apiRequest('/api/transactions/recent' + query);
}

export function fetchDayTransactions(params: {
  date?: string;
  memberId?: string;
} = {}): Promise<DayTransactionsResponse> {
  const query = new URLSearchParams();
  if (params.date) query.set('date', params.date);
  if (params.memberId) query.set('memberId', params.memberId);
  const qs = query.toString();
  return apiRequest(`/api/transactions/day${qs ? `?${qs}` : ''}`);
}

export function fetchMonthTransactions(params: {
  month?: string;
  memberId?: string;
  includeItems?: boolean;
} = {}): Promise<MonthTransactionsResponse> {
  const query = new URLSearchParams();
  if (params.includeItems) query.set('includeItems', 'true');
  if (params.month) query.set('month', params.month);
  if (params.memberId) query.set('memberId', params.memberId);
  const qs = query.toString();
  return apiRequest(`/api/transactions/month${qs ? `?${qs}` : ''}`);
}

export function createTransaction(payload: {
  id?: string;
  accountId: string;
  type: TransactionType;
  amount: string;
  categoryId: string;
  date: string;
  note: string;
}): Promise<{ transaction: EnrichedTransaction }> {
  return apiRequest('/api/transactions', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateTransaction(
  id: string,
  payload: {
    version: number;
    accountId?: string | null;
    type?: TransactionType;
    amount?: string;
    categoryId?: string;
    date?: string;
    note?: string;
  },
): Promise<{ transaction: EnrichedTransaction }> {
  return apiRequest(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function deleteTransaction(
  id: string,
): Promise<{ ok: boolean; id: string; deletedAt: string }> {
  return apiRequest(`/api/transactions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function restoreTransaction(
  id: string,
): Promise<{ transaction: EnrichedTransaction }> {
  return apiRequest(`/api/transactions/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}
