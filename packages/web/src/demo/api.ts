import {
  MESSAGES,
  buildAccountHistory,
  categoryName,
  centsToDecimalString,
  computeHoldingReturns,
  computeWealth,
  datesWithRecords,
  dayTransactions,
  expenseBreakdown,
  filterTransactionsByMember,
  monthTransactions,
  normalizeAmountText,
  nowStampInTimeZone,
  sumActiveHoldingsOverview,
  sumLinkedMarketCents,
  sumTransactions,
  toCents,
  todayInTimeZone,
  validateTransactionDraft,
  type LinkedHolding,
  type TransactionDraft,
} from '@family-finance/shared';
import { ApiError, type RequestOptions } from '../api/client';
import type { HoldingsOverviewResponse } from '../api/holdings';
import {
  categories, family, institutions, members, preferences, sampleAccounts, sampleHoldings, sampleTransactions,
  type DemoTransaction,
} from './fixtures';

const user = members[0]!;
const openingDay = todayInTimeZone(family.timezone);
const transactions = sampleTransactions(openingDay);
const holdings = sampleHoldings(openingDay);
const investmentEvents = holdings.flatMap(({ holding, events }) =>
  events.filter(event => event.accountId).map(event => ({ ...event, holdingName: holding.name })),
);
const { accounts, movements } = sampleAccounts(openingDay);
const accountOptions = accounts
  .filter(account => !account.archivedAt && account.ownerUserId === user.id)
  .map(({ id, name, type, ownerUserId, openedOn }) => ({ id, name, type, ownerUserId, openedOn, ownerNickname: user.nickname }));

function demoWealth(today: string, memberId: string | null) {
  const { current, history, balances } = computeWealth({
    today, memberId, currency: family.currency, accounts, movements, transactions,
    holdings: holdings.map(({ holding, events }) => ({
      holding, events: events.map(event => ({ ...event, deletedAt: null })),
    })),
  });
  return {
    today, current, history, updatedAt: new Date().toISOString(),
    accounts: accounts.filter(account => !memberId || account.ownerUserId === memberId).map(account => ({
      ...account, canEdit: false, balanceCents: balances.get(account.id) ?? 0,
      ownerNickname: members.find(member => member.id === account.ownerUserId)!.nickname,
    })),
  };
}

function demoLinkedHoldings(accountId: string): LinkedHolding[] {
  return holdings
    .filter(({ holding }) => holding.defaultAccountId === accountId && holding.summary.status === 'active')
    .map(({ holding: { id, name, institutionName, summary } }) => ({
      id, name, institutionName,
      marketCents: summary.currentMarketCents, cumulativeGainCents: summary.cumulativeGainCents,
    }));
}

function portfolio(memberId: string | null) {
  return holdings.filter(({ holding }) => !memberId || holding.ownerUserId === memberId);
}

function holdingsOverview(today: string, memberId: string | null): HoldingsOverviewResponse {
  const entries = portfolio(memberId).map(({ holding }) => holding);
  const active = entries.filter(({ summary }) => summary.status === 'active');
  return {
    today,
    totals: sumActiveHoldingsOverview(entries.map(({ summary }) => summary)),
    attention: {
      maturingOrOverdue: active.filter(({ summary }) => summary.isMaturingSoonOrOverdue),
      staleValuation: active.filter(({ summary }) => summary.isValuationStale),
    },
    groups: institutions.map((institution) => {
      const items = active.filter(({ institutionId }) => institutionId === institution.id);
      const totals = sumActiveHoldingsOverview(items.map(({ summary }) => summary));
      return {
        institutionId: institution.id, institutionName: institution.name, items,
        subtotalMarketCents: totals.totalMarketCents, subtotalGainCents: totals.totalGainCents,
      };
    }).filter(group => group.items.length > 0),
    settled: entries.filter(({ summary }) => summary.status === 'settled'),
  };
}

type TransactionInput = Partial<TransactionDraft> & { id?: string; version?: number };

function writeTransaction(input: TransactionInput, today: string, existing?: DemoTransaction) {
  if (existing && existing.version !== input.version) {
    throw new ApiError({ status: 409, code: 'VERSION_CONFLICT', message: MESSAGES.versionConflict });
  }

  const accountId = input.accountId === undefined ? existing?.accountId : input.accountId;
  const account = accountOptions.find(item => item.id === accountId);
  const draft: TransactionDraft = {
    type: input.type ?? existing?.type ?? 'expense',
    amount: input.amount ?? (existing ? centsToDecimalString(existing.amountCents, family.currency) : ''),
    date: input.date ?? existing?.occurredOn ?? today,
    categoryId: input.categoryId ?? existing?.categoryId ?? '',
    accountId: account?.id ?? null,
    note: (input.note ?? existing?.note ?? '').trim(),
  };
  const fieldErrors = validateTransactionDraft(draft, {
    today, categories, currency: family.currency, mode: existing ? 'edit' : 'create',
  });
  if (existing && accountId != null && !account) {
    fieldErrors.push({ field: 'accountId', message: MESSAGES.accountRequired });
  }
  if (account && draft.date < account.openedOn) {
    fieldErrors.push({ field: 'occurred-on', message: '日期不能早于开户日期' });
  }
  if (fieldErrors.length) {
    throw new ApiError({
      status: 400, code: 'VALIDATION_ERROR', message: fieldErrors[0]!.message, fieldErrors,
    });
  }

  const now = new Date();
  const timestamp = now.toISOString();
  const time = (existing?.occurredAt ?? nowStampInTimeZone(family.timezone, now)).slice(10);
  const transaction: DemoTransaction = {
    id: existing?.id ?? input.id ?? crypto.randomUUID(), type: draft.type, categoryId: draft.categoryId,
    accountId: draft.accountId, accountName: account?.name ?? null,
    categoryName: categoryName(categories, draft.categoryId), occurredOn: draft.date,
    occurredAt: draft.date + time, note: draft.note, amountCents: toCents(normalizeAmountText(draft.amount)),
    createdBy: user.id, updatedBy: user.id, createdByNickname: user.nickname, createdByStatus: user.status,
    version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp, canEdit: true, deletedAt: null,
  };
  if (existing) Object.assign(existing, transaction);
  else transactions.push(transaction);
  return { transaction };
}

export function demoRequest(path: string, { method = 'GET', body }: RequestOptions = {}): unknown {
  const { pathname, searchParams } = new URL(path, 'https://demo.invalid');
  const today = todayInTimeZone(family.timezone);
  if (method === 'GET') {
    switch (pathname) {
      case '/api/bootstrap':
        return { initialized: true, user, family, preferences, today };
      case '/api/family':
        return { family, members, preferences };
      case '/api/categories':
        return { items: categories };
      case '/api/institutions':
        return { items: institutions };
      case '/api/accounts/wealth':
        return demoWealth(today, searchParams.get('memberId'));
      case '/api/accounts': {
        const items = demoWealth(today, null).accounts.map(account => ({
          ...account, linkedMarketCents: sumLinkedMarketCents(demoLinkedHoldings(account.id)),
        }));
        return { today, items };
      }
      case '/api/accounts/options':
        return { items: accountOptions };
      case '/api/transactions/recent': {
        const items = filterTransactionsByMember(transactions, searchParams.get('memberId'))
          .filter(row => row.occurredOn <= today)
          .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)
            || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        return { today, items: items.slice(0, 6) };
      }
      case '/api/transactions/day': {
        const date = searchParams.get('date') ?? today;
        const selected = filterTransactionsByMember(transactions, searchParams.get('memberId'));
        const items = dayTransactions(selected, date);
        return { date, today, items, totals: sumTransactions(items) };
      }
      case '/api/transactions/month': {
        const month = searchParams.get('month') ?? today.slice(0, 7);
        const selected = filterTransactionsByMember(transactions, searchParams.get('memberId'));
        return {
          month, today, totals: sumTransactions(monthTransactions(selected, month)),
          items: searchParams.get('includeItems') === 'true' ? monthTransactions(selected, month) : undefined,
          expenseBreakdown: expenseBreakdown(selected, categories, month),
          activeDates: [...datesWithRecords(selected, month)].sort(),
        };
      }
      case '/api/market/capabilities':
        return { chinaEnabled: false, chinaWealthEnabled: false, bankEnabled: false, cmbAvailable: false, goldEnabled: false, globalProvider: 'off', autoSync: false };
      case '/api/holdings':
        return holdingsOverview(today, searchParams.get('memberId'));
      case '/api/holdings/performance':
        return {
          today,
          items: portfolio(searchParams.get('memberId')).map(({ holding, events }) => ({
            holdingId: holding.id,
            points: computeHoldingReturns(
              events.map((row) => ({ ...row, deletedAt: null })),
              family.currency,
              holding.currency,
            ),
          })),
        };
    }
    if (pathname.startsWith('/api/accounts/')) {
      const account = demoWealth(today, null).accounts.find(item => pathname === '/api/accounts/' + item.id);
      if (account) {
        const items = buildAccountHistory(account.id, accounts, movements, transactions, investmentEvents, today);
        return { today, account, items, linkedHoldings: demoLinkedHoldings(account.id) };
      }
    }
    const detail = holdings.find(({ holding }) => pathname === '/api/holdings/' + holding.id);
    if (detail) return { ...detail, today, summary: detail.holding.summary };
  }

  const input = (body ?? {}) as TransactionInput;
  if (method === 'POST' && pathname === '/api/transactions') {
    const duplicate = input.id && transactions.find(({ id }) => id === input.id);
    if (duplicate && !duplicate.deletedAt) return { transaction: duplicate };
    if (!duplicate) return writeTransaction(input, today);
  }

  const match = /^\/api\/transactions\/([^/]+)(\/restore)?$/.exec(pathname);
  if (match) {
    const transaction = transactions.find(({ id }) => match[1] === encodeURIComponent(id));
    if (transaction?.canEdit) {
      if (method === 'POST' && match[2] && transaction.deletedAt) {
        transaction.deletedAt = null;
        return { transaction };
      }
      if (!match[2] && !transaction.deletedAt) {
        if (method === 'PATCH') return writeTransaction(input, today, transaction);
        if (method === 'DELETE') {
          transaction.deletedAt = new Date().toISOString();
          return { ok: true, id: transaction.id, deletedAt: transaction.deletedAt };
        }
      }
    }
  }

  throw new ApiError({
    status: 404, code: 'NOT_FOUND', message: '这项操作在公开演示中不可用',
  });
}
