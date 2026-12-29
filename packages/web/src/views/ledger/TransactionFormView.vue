<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, RefreshCw } from 'lucide-vue-next';
import {
  MAX_NOTE_LENGTH,
  MESSAGES,
  centsToDecimalString,
  countChars,
  isIsoDate,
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
import FieldErrors from '../../components/common/FieldErrors.vue';
import TransactionAccountField from '../../components/business/TransactionAccountField.vue';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { categoryLabel, localizeMessage, txTypeLabel } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const { t } = useI18n();
const { currencySymbol, currencyCode, amountPlaceholder, amountInputMode } = useMoney();

const editingId = computed(() =>
  typeof route.params.id === 'string' && route.params.id.length > 0 ? route.params.id : null,
);
const isEditMode = computed(() => Boolean(editingId.value));

const loading = ref(true);
const submitting = ref(false);
const errorSummary = ref('');
const allFieldErrors = ref<FieldError[]>([]);
const fieldErrorMap = ref<Record<string, string>>({});
const versionConflict = ref(false);
const sessionExpired = ref(false);

const currentVersion = ref(1);
const originalCategoryId = ref<string | null>(null);
const clientMutationId = ref(crypto.randomUUID());

const typeOptions = computed(() => [
  { label: txTypeLabel('expense'), value: 'expense' },
  { label: txTypeLabel('income'), value: 'income' },
]);

const form = reactive<TransactionDraft>({
  type: route.query.type === 'income' ? 'income' : 'expense',
  amount: '',
  categoryId: typeof route.query.categoryId === 'string' ? route.query.categoryId : '',
  date:
    typeof route.query.date === 'string' && isIsoDate(route.query.date)
      ? route.query.date
      : auth.today,
  note: '',
});

const baseline = ref<TransactionDraft>({ ...form });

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

async function loadInitialState() {
  loading.value = true;
  errorSummary.value = '';
  versionConflict.value = false;
  try {
    await Promise.all([dict.loadCategories(true), dict.loadMembers()]);
    if (isEditMode.value && editingId.value) {
      const hintDate =
        typeof route.query.date === 'string' && isIsoDate(route.query.date)
          ? route.query.date
          : auth.today;
      const dayRes = await fetchDayTransactions({ date: hintDate });
      auth.setToday(dayRes.today);
      const found = dayRes.items.find((item) => item.id === editingId.value);
      if (!found) {
        errorSummary.value = t('txForm.notFound');
        return;
      }
      form.type = found.type;
      form.amount = centsToDecimalString(found.amountCents, currencyCode.value);
      form.categoryId = found.categoryId;
      form.accountId = found.accountId ?? null;
      form.date = found.occurredOn;
      form.note = found.note;
      currentVersion.value = found.version;
      originalCategoryId.value = found.categoryId;
    } else {
      const requestedCategoryId =
        typeof route.query.categoryId === 'string' ? route.query.categoryId : '';
      const validRequested = availableCategories.value.some(
        (cat) => cat.id === requestedCategoryId,
      );
      form.categoryId = validRequested ? requestedCategoryId : pickDefaultCategory(form.type);
    }
    baseline.value = { ...form };
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('txForm.loadFailed');
  } finally {
    loading.value = false;
  }
}

async function handleSubmit(addAnother = false) {
  errorSummary.value = '';
  allFieldErrors.value = [];
  fieldErrorMap.value = {};
  versionConflict.value = false;
  sessionExpired.value = false;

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
      const res = await updateTransaction(editingId.value, {
        version: currentVersion.value,
        accountId: form.accountId,
        type: form.type,
        amount: form.amount,
        categoryId: form.categoryId,
        date: form.date,
        note: form.note,
      });
      ui.showToast(MESSAGES.savedToast, 'success');
      await router.replace({
        path: '/ledger',
        query:
          res.transaction.occurredOn === auth.today
            ? undefined
            : { date: res.transaction.occurredOn },
      });
    } else if (form.accountId) {
      const res = await createTransaction({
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
      clientMutationId.value = crypto.randomUUID();

      if (addAnother) {
        form.amount = '';
        form.accountId = null;
        form.note = '';
        baseline.value = { ...form };
      } else {
        await router.replace({
          path: '/ledger',
          query:
            res.transaction.occurredOn === auth.today
              ? undefined
              : { date: res.transaction.occurredOn },
        });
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

async function handleBack() {
  if (isTransactionDraftDirty(baseline.value, form)) {
    const leave = await ui.confirm({
      title: t('txModal.discardTitle'),
      message: t('txModal.discardMessage'),
      confirmLabel: t('txForm.discardBack'),
      danger: true,
    });
    if (!leave) return;
  }
  router.back();
}

onMounted(() => {
  void loadInitialState();
});
</script>

<template>
  <section class="form-shell stack-lg">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="handleBack">
          <ArrowLeft :size="16" :stroke-width="1.75" class="btn-ico" />
          {{ t('common.back') }}
        </el-button>
        <div>
          <p class="eyebrow">
            {{ isEditMode ? t('txForm.editEyebrow') : t('txForm.newEyebrow') }}
          </p>
          <h1 class="page-title">
            {{ isEditMode ? t('txModal.editTitle') : t('txModal.createTitle') }}
          </h1>
        </div>
      </div>
    </header>

    <el-card shadow="never">
      <el-skeleton v-if="loading" :rows="5" animated />

      <div v-else class="stack-md">
        <FieldErrors :summary="errorSummary" :errors="allFieldErrors" />

        <div v-if="versionConflict" class="row-wrap">
          <el-button size="small" plain type="primary" @click="loadInitialState">
            <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
            {{ t('common.refreshLatest') }}
          </el-button>
        </div>

        <div v-if="sessionExpired" class="row-wrap">
          <RouterLink to="/login">
            <el-button size="small" type="primary">{{ t('common.relogin') }}</el-button>
          </RouterLink>
        </div>

        <el-form label-position="top" @submit.prevent="handleSubmit(false)">
          <el-form-item :label="t('txForm.typeLabel')">
            <el-segmented
              :model-value="form.type"
              :options="typeOptions"
              @change="handleTypeChange"
            />
          </el-form-item>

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
              <template #prefix><span class="mono currency-prefix">{{ currencySymbol }}</span></template>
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
                fieldErrorMap['occurred-on']
                  ? localizeMessage(fieldErrorMap['occurred-on'])
                  : undefined
              "
            >
              <el-date-picker
                v-model="form.date"
                type="date"
                value-format="YYYY-MM-DD"
                format="YYYY-MM-DD"
                :clearable="false"
                :disabled-date="disableOutOfRangeDate"
              />
            </el-form-item>

            <el-form-item
              :error="fieldErrorMap.note ? localizeMessage(fieldErrorMap.note) : undefined"
            >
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

          <div class="row-wrap form-actions">
            <el-button
              type="primary"
              native-type="submit"
              :loading="submitting"
              :disabled="!isEditMode && !form.accountId"
            >
              {{ t('common.save') }}
            </el-button>
            <el-button
              v-if="!isEditMode"
              plain
              type="primary"
              :disabled="submitting || !form.accountId"
              @click="handleSubmit(true)"
            >
              {{ t('txModal.saveAndAdd') }}
            </el-button>
            <el-button @click="handleBack">{{ t('common.cancel') }}</el-button>
          </div>
        </el-form>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.form-shell {
  max-width: 680px;
}

.btn-ico {
  margin-right: 4px;
}

.currency-prefix {
  font-size: 18px;
  font-weight: 700;
  color: var(--color-muted);
}

.amount-el-input :deep(.el-input__inner) {
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 700;
  height: 48px;
}

.category-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.label-full {
  width: 100%;
}

.form-actions {
  padding-top: 0.5rem;
}
</style>
