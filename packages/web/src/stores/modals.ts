import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { TransactionType } from '@family-finance/shared';
import type { EnrichedTransaction } from '../api/transactions';

export interface OpenTransactionModalOptions {
  mode?: 'create' | 'edit';
  transaction?: EnrichedTransaction | null;
  date?: string;
  type?: TransactionType;
  categoryId?: string;
}

export const useModalsStore = defineStore('modals', () => {
  const transactionOpen = ref(false);
  const transactionMode = ref<'create' | 'edit'>('create');
  const editingTransaction = ref<EnrichedTransaction | null>(null);
  const transactionInitialDate = ref<string | undefined>(undefined);
  const transactionInitialType = ref<TransactionType>('expense');
  const transactionInitialCategoryId = ref<string | undefined>(undefined);

  const holdingCreateOpen = ref(false);

  // Reactive counters so active views automatically refresh after modal saves
  const ledgerVersion = ref(0);
  const holdingsVersion = ref(0);

  function openTransactionCreate(options: Omit<OpenTransactionModalOptions, 'mode' | 'transaction'> = {}): void {
    transactionMode.value = 'create';
    editingTransaction.value = null;
    transactionInitialDate.value = options.date;
    transactionInitialType.value = options.type ?? 'expense';
    transactionInitialCategoryId.value = options.categoryId;
    transactionOpen.value = true;
  }

  function openTransactionEdit(transaction: EnrichedTransaction): void {
    transactionMode.value = 'edit';
    editingTransaction.value = transaction;
    transactionInitialDate.value = transaction.occurredOn;
    transactionInitialType.value = transaction.type;
    transactionInitialCategoryId.value = transaction.categoryId;
    transactionOpen.value = true;
  }

  function closeTransactionModal(): void {
    transactionOpen.value = false;
  }

  function openHoldingCreate(): void {
    holdingCreateOpen.value = true;
  }

  function closeHoldingCreate(): void {
    holdingCreateOpen.value = false;
  }

  function notifyLedgerChanged(): void {
    ledgerVersion.value += 1;
  }

  function notifyHoldingsChanged(): void {
    holdingsVersion.value += 1;
  }

  return {
    transactionOpen,
    transactionMode,
    editingTransaction,
    transactionInitialDate,
    transactionInitialType,
    transactionInitialCategoryId,
    holdingCreateOpen,
    ledgerVersion,
    holdingsVersion,
    openTransactionCreate,
    openTransactionEdit,
    closeTransactionModal,
    openHoldingCreate,
    closeHoldingCreate,
    notifyLedgerChanged,
    notifyHoldingsChanged,
  };
});
