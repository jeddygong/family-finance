import type {
  CategoryRecord,
  ExpenseBreakdown,
  ExpenseBreakdownRow,
  TotalsSummary,
  TransactionRecord,
  TransactionType,
} from './types';

function isActiveRecord(record: { deletedAt?: string | null }): boolean {
  return !record.deletedAt;
}

export function categoryName(
  categories: ReadonlyArray<Pick<CategoryRecord, 'id' | 'name'>>,
  categoryId: string,
): string {
  const found = categories.find((category) => category.id === categoryId);
  return found ? found.name : '未命名分类';
}

export function selectableCategories(
  categories: ReadonlyArray<CategoryRecord>,
  type: TransactionType,
  includeCategoryId?: string,
): CategoryRecord[] {
  return categories
    .filter(
      (category) =>
        category.type === type && (!category.disabled || category.id === includeCategoryId),
    )
    .slice()
    .sort((left, right) => left.sort - right.sort);
}

export function preferredCategoryId(
  categories: ReadonlyArray<CategoryRecord>,
  type: TransactionType,
  lastCategoryId?: string | null,
): string {
  const available = selectableCategories(categories, type).filter(
    (category) => !category.disabled,
  );
  if (lastCategoryId && available.some((category) => category.id === lastCategoryId)) {
    return lastCategoryId;
  }
  const preset = available.find((category) => category.isPreset);
  if (preset) return preset.id;
  return available[0]?.id ?? '';
}

export function isCategoryUsed(
  transactions: ReadonlyArray<Pick<TransactionRecord, 'categoryId'>>,
  categoryId: string,
): boolean {
  return transactions.some((transaction) => transaction.categoryId === categoryId);
}

export function filterTransactionsByMember<
  TRecord extends { createdBy?: string; deletedAt?: string | null },
>(transactions: ReadonlyArray<TRecord>, memberUserId?: string | null): TRecord[] {
  return transactions.filter((transaction) => {
    if (!isActiveRecord(transaction)) return false;
    if (!memberUserId) return true;
    return transaction.createdBy === memberUserId;
  });
}

export function sumTransactions(
  transactions: ReadonlyArray<
    Pick<TransactionRecord, 'type' | 'amountCents'> & { deletedAt?: string | null }
  >,
): TotalsSummary {
  let income = 0;
  let expense = 0;
  for (const transaction of transactions) {
    if (!isActiveRecord(transaction)) continue;
    if (transaction.type === 'income') income += transaction.amountCents;
    else expense += transaction.amountCents;
  }
  return {
    income,
    expense,
    balance: income - expense,
  };
}

export function dayTransactions<
  TRecord extends Pick<
    TransactionRecord,
    'id' | 'occurredOn' | 'occurredAt' | 'createdAt'
  > & { deletedAt?: string | null },
>(transactions: ReadonlyArray<TRecord>, isoDate: string): TRecord[] {
  return transactions
    .filter((transaction) => isActiveRecord(transaction) && transaction.occurredOn === isoDate)
    .slice()
    .sort((left, right) => {
      if (left.occurredAt !== right.occurredAt) {
        return left.occurredAt < right.occurredAt ? 1 : -1;
      }
      if (left.createdAt !== right.createdAt) {
        return left.createdAt < right.createdAt ? 1 : -1;
      }
      return left.id < right.id ? 1 : -1;
    });
}

export function monthTransactions<
  TRecord extends Pick<TransactionRecord, 'occurredOn'> & { deletedAt?: string | null },
>(transactions: ReadonlyArray<TRecord>, yearMonth: string): TRecord[] {
  return transactions.filter(
    (transaction) =>
      isActiveRecord(transaction) && transaction.occurredOn.slice(0, 7) === yearMonth,
  );
}

export function expenseBreakdown(
  transactions: ReadonlyArray<
    Pick<TransactionRecord, 'type' | 'amountCents' | 'categoryId' | 'occurredOn'> & {
      deletedAt?: string | null;
    }
  >,
  categories: ReadonlyArray<Pick<CategoryRecord, 'id' | 'name'>>,
  yearMonth: string,
): ExpenseBreakdown {
  const amountsByCategory = new Map<string, number>();
  let total = 0;

  for (const transaction of monthTransactions(transactions, yearMonth)) {
    if (transaction.type !== 'expense') continue;
    total += transaction.amountCents;
    const previous = amountsByCategory.get(transaction.categoryId) ?? 0;
    amountsByCategory.set(transaction.categoryId, previous + transaction.amountCents);
  }

  if (total === 0) {
    return { total: 0, rows: [] };
  }

  const rows: ExpenseBreakdownRow[] = [...amountsByCategory.entries()].map(
    ([catId, cents]) => ({
      id: catId,
      name: categoryName(categories, catId),
      cents,
      percent: Math.round((cents * 100) / total),
    }),
  );

  rows.sort(
    (left, right) =>
      right.cents - left.cents || left.name.localeCompare(right.name, 'zh-CN'),
  );

  return { total, rows };
}

export function datesWithRecords(
  transactions: ReadonlyArray<
    Pick<TransactionRecord, 'occurredOn'> & { deletedAt?: string | null }
  >,
  yearMonth: string,
): Set<string> {
  const dates = new Set<string>();
  for (const transaction of monthTransactions(transactions, yearMonth)) {
    dates.add(transaction.occurredOn);
  }
  return dates;
}
