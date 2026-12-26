<script setup lang="ts">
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
import FieldErrors from '../common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();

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

const typeOptions = [
  { label: '支出', value: 'expense' },
  { label: '收入', value: 'income' },
];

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
      form.amount = centsToDecimalString(tx.amountCents);
      form.categoryId = tx.categoryId;
      form.date = tx.occurredOn;
      form.note = tx.note;
    } else {
      editingId.value = null;
      currentVersion.value = 1;
      originalCategoryId.value = null;
      clientMutationId.value = crypto.randomUUID();
      form.type = modals.transactionInitialType;
      form.amount = '';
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
    errorSummary.value = error instanceof ApiError ? error.message : '加载分类失败';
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
      errorSummary.value = '该记录已被删除';
      return;
    }
    currentVersion.value = latest.version;
    originalCategoryId.value = latest.categoryId;
    form.type = latest.type;
    form.amount = centsToDecimalString(latest.amountCents);
    form.categoryId = latest.categoryId;
    form.date = latest.occurredOn;
    form.note = latest.note;
    baseline.value = { ...form };
    ui.showToast('已刷新为最新记录', 'info');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : '刷新失败';
  } finally {
    loading.value = false;
  }
}

async function handleSubmit(addAnother = false) {
  resetErrors();

  const localErrors = validateTransactionDraft(form, {
    today: auth.today,
    categories: dict.categories,
    originalCategoryId: isEditMode.value ? originalCategoryId.value : null,
  });
  if (localErrors.length > 0) {
    allFieldErrors.value = localErrors;
    fieldErrorMap.value = mapFieldErrors(localErrors);
    errorSummary.value = localErrors[0]?.message ?? '请检查输入项';
    return;
  }

  submitting.value = true;
  try {
    if (isEditMode.value && editingId.value) {
      await updateTransaction(editingId.value, {
        version: currentVersion.value,
        type: form.type,
        amount: form.amount,
        categoryId: form.categoryId,
        date: form.date,
        note: form.note,
      });
      ui.showToast(MESSAGES.savedToast, 'success');
      modals.notifyLedgerChanged();
      modals.closeTransactionModal();
    } else {
      await createTransaction({
        id: clientMutationId.value,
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
      title: '放弃未保存的输入？',
      message: '当前填写的账目内容尚未保存，确认关闭吗？',
      confirmLabel: '放弃并关闭',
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
  <el-dialog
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
          <h3 class="section-title">{{ isEditMode ? '编辑收支记录' : '记一笔' }}</h3>
          <p class="field-hint">
            {{ isEditMode ? '修改当前账目明细并同步刷新合计' : '快速录入家庭日常支出或收入' }}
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
          刷新最新数据
        </el-button>
      </div>

      <div v-if="sessionExpired" class="row-wrap">
        <RouterLink to="/login" @click="modals.closeTransactionModal()">
          <el-button size="small" type="primary">前往重新登录</el-button>
        </RouterLink>
      </div>

      <el-form label-position="top" @submit.prevent="handleSubmit(false)">
        <div class="row-between type-row">
          <el-segmented
            :model-value="form.type"
            :options="typeOptions"
            @change="handleTypeChange"
          />
          <span class="field-hint mono">基准日 {{ auth.today }}</span>
        </div>

        <el-form-item label="金额（元）" required :error="fieldErrorMap.amount">
          <el-input
            v-model="form.amount"
            size="large"
            inputmode="decimal"
            placeholder="0.00"
            class="mono amount-el-input"
          >
            <template #prefix>
              <span class="mono currency-prefix">¥</span>
            </template>
          </el-input>
        </el-form-item>

        <el-form-item label="收支分类" required :error="fieldErrorMap.category">
          <div class="category-chips">
            <el-check-tag
              v-for="cat in availableCategories"
              :key="cat.id"
              :checked="form.categoryId === cat.id"
              @change="form.categoryId = cat.id"
            >
              {{ cat.name }}{{ cat.disabled ? '（已停用）' : '' }}
            </el-check-tag>
          </div>
        </el-form-item>

        <div class="form-grid form-grid-2">
          <el-form-item label="日期" required :error="fieldErrorMap['occurred-on']">
            <el-date-picker
              v-model="form.date"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableOutOfRangeDate"
              placeholder="选择日期"
            />
          </el-form-item>

          <el-form-item :error="fieldErrorMap.note">
            <template #label>
              <div class="row-between label-full">
                <span>备注（选填）</span>
                <span class="field-hint mono">{{ noteCharCount }}/{{ MAX_NOTE_LENGTH }}</span>
              </div>
            </template>
            <el-input
              v-model="form.note"
              placeholder="例如：午饭、买菜、交通"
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
          :disabled="submitting"
          @click="handleSubmit(true)"
        >
          保存并再记一笔
        </el-button>
        <span v-else />

        <div class="row-wrap">
          <el-button @click="handleBeforeClose(() => modals.closeTransactionModal())">取消</el-button>
          <el-button type="primary" :loading="submitting" @click="handleSubmit(false)">
            确认保存
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.dialog-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}

.type-row {
  margin-bottom: 1rem;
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
