<script setup lang="ts">
import AppDialog from '../common/AppDialog.vue';
import { computed, reactive, ref, watch } from 'vue';
import { ReceiptText, RefreshCw } from 'lucide-vue-next';
import {
  MAX_NOTE_LENGTH,
  MESSAGES,
  centsToDecimalString,
  countChars,
  isTransactionDraftDirty,
  minRecordDate,
  preferredCategoryId,
  selectableCategories,
  validateTransactionDraft,
  type FieldError,
  type TransactionDraft,
  type TransactionType,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import {
  createTransaction,
  fetchDayTransactions,
  updateTransaction,
} from '../../api/transactions';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { categoryLabel, localizeMessage, txTypeLabel } from '../../i18n/domain';
import FieldErrors from '../common/FieldErrors.vue';
import TransactionAccountField from '../business/TransactionAccountField.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();
const { t } = useI18n();
const { currencySymbol, currencyCode, amountPlaceholder, amountInputMode } = useMoney();

const loading = ref(false);
const submitting = ref(false);
const errorSummary = ref('');
const allFieldErrors = ref<FieldError[]>([]);
const fieldErrorMap = ref<Record<string, string>>({});
const versionConflict = ref(false);
const sessionExpired = ref(false);

const currentVersion = ref(1);
const editingId = ref<string | null>(null);
const originalCategoryId = ref<string | null>(null);
const clientMutationId = ref(crypto.randomUUID());

const typeOptions = computed(() => [
  { label: txTypeLabel('expense'), value: 'expense' },
  { label: txTypeLabel('income'), value: 'income' },
]);

const form = reactive<TransactionDraft>({
  type: 'expense',
  amount: '',
  categoryId: '',
  date: auth.today,
  note: '',
});

const baseline = ref<TransactionDraft>({ ...form });

const isEditMode = computed(() => modals.transactionMode === 'edit' && Boolean(editingId.value));

const availableCategories = computed(() =>
  selectableCategories(
    dict.categories,
    form.type,
    isEditMode.value ? (originalCategoryId.value ?? undefined) : undefined,
  ),
);

const noteCharCount = computed(() => countChars(form.note.trim()));

function pickDefaultCategory(type: TransactionType): string {
  const lastId =
    type === 'expense'
      ? auth.preferences?.lastExpenseCategoryId
      : auth.preferences?.lastIncomeCategoryId;
  return preferredCategoryId(dict.categories, type, lastId);
}

function handleTypeChange(nextType: string | number) {
  const typed = nextType === 'income' ? 'income' : 'expense';
  form.type = typed;
  form.categoryId = pickDefaultCategory(typed);
}

function disableOutOfRangeDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today || iso < minRecordDate(auth.today);
}

function resetErrors() {
  errorSummary.value = '';
  allFieldErrors.value = [];
  fieldErrorMap.value = {};
  versionConflict.value = false;
  sessionExpired.value = false;
}

async function hydrateModal() {
  resetErrors();
  loading.value = true;
  try {
    await dict.loadCategories();
    if (modals.transactionMode === 'edit' && modals.editingTransaction) {
      const tx = modals.editingTransaction;
      editingId.value = tx.id;
      currentVersion.value = tx.version;
      originalCategoryId.value = tx.categoryId;
      form.type = tx.type;
      form.amount = centsToDecimalString(tx.amountCents, currencyCode.value);
      form.categoryId = tx.categoryId;
      form.accountId = tx.accountId ?? null;
      form.date = tx.occurredOn;
      form.note = tx.note;
    } else {
      editingId.value = null;
      currentVersion.value = 1;
      originalCategoryId.value = null;
      clientMutationId.value = crypto.randomUUID();
      form.type = modals.transactionInitialType;
      form.amount = '';
      form.accountId = null;
      form.date = modals.transactionInitialDate ?? auth.today;
      form.note = '';
      const requestedCat = modals.transactionInitialCategoryId;
      const validRequested =
        requestedCat &&
        selectableCategories(dict.categories, form.type).some((cat) => cat.id === requestedCat);
      form.categoryId = validRequested ? requestedCat : pickDefaultCategory(form.type);
    }
    baseline.value = { ...form };
  } catch (error) {
    errorSummary.value =
      error instanceof ApiError ? error.message : t('txModal.loadCategoriesFailed');
  } finally {
    loading.value = false;
  }
}

async function refreshEditingRecord() {
  if (!editingId.value) return;
  resetErrors();
  loading.value = true;
  try {
    const dayRes = await fetchDayTransactions({ date: form.date });
    const latest = dayRes.items.find((item) => item.id === editingId.value);
    if (!latest) {
      errorSummary.value = t('txModal.deletedRecord');
      return;
    }
    currentVersion.value = latest.version;
    originalCategoryId.value = latest.categoryId;
    form.type = latest.type;
    form.amount = centsToDecimalString(latest.amountCents, currencyCode.value);
    form.categoryId = latest.categoryId;
    form.accountId = latest.accountId ?? null;
    form.date = latest.occurredOn;
    form.note = latest.note;
    baseline.value = { ...form };
    ui.showToast(t('txModal.refreshedToast'), 'info');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('txModal.refreshFailed');
  } finally {
    loading.value = false;
  }
}

async function handleSubmit(addAnother = false) {
  resetErrors();

  const localErrors = validateTransactionDraft(form, {
    mode: isEditMode.value ? 'edit' : 'create',
    today: auth.today,
    currency: currencyCode.value,
    categories: dict.categories,
    originalCategoryId: isEditMode.value ? originalCategoryId.value : null,
  });
  if (localErrors.length > 0) {
    allFieldErrors.value = localErrors;
    fieldErrorMap.value = mapFieldErrors(localErrors);
    errorSummary.value = localErrors[0]?.message ?? t('common.checkInput');
    return;
  }

  submitting.value = true;
  try {
    if (isEditMode.value && editingId.value) {
      await updateTransaction(editingId.value, {
        version: currentVersion.value,
        accountId: form.accountId,
        type: form.type,
        amount: form.amount,
        categoryId: form.categoryId,
        date: form.date,
        note: form.note,
      });
      ui.showToast(MESSAGES.savedToast, 'success');
      modals.notifyLedgerChanged();
      modals.closeTransactionModal();
    } else if (form.accountId) {
      await createTransaction({
        id: clientMutationId.value,
        accountId: form.accountId,
        type: form.type,
        amount: form.amount,
        categoryId: form.categoryId,
        date: form.date,
        note: form.note,
      });
      auth.patchLastCategory(form.type, form.categoryId);
      ui.showToast(MESSAGES.savedToast, 'success');
      modals.notifyLedgerChanged();
      clientMutationId.value = crypto.randomUUID();

      if (addAnother) {
        form.amount = '';
        form.accountId = null;
        form.note = '';
        baseline.value = { ...form };
      } else {
        modals.closeTransactionModal();
      }
    }
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        sessionExpired.value = true;
        errorSummary.value = MESSAGES.sessionExpiredOnSave;
      } else if (error.status === 409) {
        versionConflict.value = true;
        errorSummary.value = error.message;
      } else {
        errorSummary.value = error.message;
        allFieldErrors.value = error.fieldErrors;
        fieldErrorMap.value = mapFieldErrors(error.fieldErrors);
      }
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}

async function handleBeforeClose(done: () => void) {
  if (isTransactionDraftDirty(baseline.value, form)) {
    const confirmed = await ui.confirm({
      title: t('txModal.discardTitle'),
      message: t('txModal.discardMessage'),
      confirmLabel: t('txModal.discardConfirm'),
      danger: true,
    });
    if (!confirmed) return;
  }
  done();
}

watch(
  () => modals.transactionOpen,
  (isOpen) => {
    if (isOpen) {
      void hydrateModal();
    }
  },
);
</script>

<template>
  <AppDialog
    :busy="submitting"
    v-model="modals.transactionOpen"
    width="560px"
    align-center
    destroy-on-close
    :before-close="handleBeforeClose"
    class="responsive-dialog"
  >
    <template #header>
      <div class="dialog-head">
        <span class="metric-icon metric-icon-blue">
          <ReceiptText :size="18" :stroke-width="1.75" />
        </span>
        <div>
          <h3 class="section-title">
            {{ isEditMode ? t('txModal.editTitle') : t('txModal.createTitle') }}
          </h3>
          <p class="field-hint">
            {{ isEditMode ? t('txModal.editSub') : t('txModal.createSub') }}
          </p>
        </div>
      </div>
    </template>

    <el-skeleton v-if="loading" :rows="4" animated />

    <div v-else class="stack-md">
      <FieldErrors :summary="errorSummary" :errors="allFieldErrors" />

      <div v-if="versionConflict" class="row-wrap">
        <el-button size="small" plain type="primary" @click="refreshEditingRecord">
          <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
          {{ t('common.refreshLatest') }}
        </el-button>
      </div>

      <div v-if="sessionExpired" class="row-wrap">
        <RouterLink to="/login" @click="modals.closeTransactionModal()">
          <el-button size="small" type="primary">{{ t('common.relogin') }}</el-button>
        </RouterLink>
      </div>

      <el-form label-position="top" @submit.prevent="handleSubmit(false)">
        <div class="row-between type-row">
          <el-segmented
            :model-value="form.type"
            :options="typeOptions"
            @change="handleTypeChange"
          />
          <span class="field-hint mono">{{ t('txModal.baseDate', { date: auth.today }) }}</span>
        </div>

        <el-form-item
          :label="t('common.amountWithCurrency')"
          required
          :error="fieldErrorMap.amount ? localizeMessage(fieldErrorMap.amount) : undefined"
        >
          <el-input
            v-model="form.amount"
            size="large"
            :inputmode="amountInputMode"
            :placeholder="amountPlaceholder"
            class="mono amount-el-input"
          >
            <template #prefix>
              <span class="mono currency-prefix">{{ currencySymbol }}</span>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item
          :label="t('ledger.category')"
          required
          :error="fieldErrorMap.category ? localizeMessage(fieldErrorMap.category) : undefined"
        >
          <div class="category-chips">
            <el-check-tag
              v-for="cat in availableCategories"
              :key="cat.id"
              :checked="form.categoryId === cat.id"
              @change="form.categoryId = cat.id"
            >
              {{ categoryLabel(cat.name) }}{{ cat.disabled ? t('common.disabledSuffix') : '' }}
            </el-check-tag>
          </div>
        </el-form-item>

        <TransactionAccountField
          v-model="form.accountId"
          :date="form.date"
          :required="!isEditMode"
          :error="fieldErrorMap.accountId"
        />

        <div class="form-grid form-grid-2">
          <el-form-item
            :label="t('common.date')"
            required
            :error="
              fieldErrorMap['occurred-on'] ? localizeMessage(fieldErrorMap['occurred-on']) : undefined
            "
          >
            <el-date-picker
              v-model="form.date"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableOutOfRangeDate"
              :placeholder="t('txModal.selectDate')"
            />
          </el-form-item>

          <el-form-item :error="fieldErrorMap.note ? localizeMessage(fieldErrorMap.note) : undefined">
            <template #label>
              <div class="row-between label-full">
                <span>{{ t('common.optionalNote') }}</span>
                <span class="field-hint mono">{{ noteCharCount }}/{{ MAX_NOTE_LENGTH }}</span>
              </div>
            </template>
            <el-input
              v-model="form.note"
              :placeholder="t('ledger.notePlaceholder')"
              clearable
            />
          </el-form-item>
        </div>
      </el-form>
    </div>

    <template #footer>
      <div class="row-between dialog-foot">
        <el-button
          v-if="!isEditMode"
          plain
          type="primary"
          :disabled="loading || submitting || !form.accountId"
          @click="handleSubmit(true)"
        >
          {{ t('txModal.saveAndAdd') }}
        </el-button>
        <span v-else />

        <div class="row-wrap">
          <el-button @click="handleBeforeClose(() => modals.closeTransactionModal())">
            {{ t('common.cancel') }}
          </el-button>
          <el-button
            type="primary"
            :loading="submitting"
            :disabled="loading || (!isEditMode && !form.accountId)"
            @click="handleSubmit(false)"
          >
            {{ t('common.confirmSave') }}
          </el-button>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.dialog-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}

.type-row {
  margin-bottom: 1rem;
  flex-wrap: wrap;
}

.currency-prefix {
  font-size: 18px;
  font-weight: 700;
  color: var(--color-muted);
}

.amount-el-input :deep(.el-input__inner) {
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 700;
  height: 46px;
}

.category-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.label-full {
  width: 100%;
}

.btn-ico {
  margin-right: 4px;
}

.dialog-foot {
  flex-wrap: wrap;
}
</style>
