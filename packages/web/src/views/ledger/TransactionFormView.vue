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
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();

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

const typeOptions = [
  { label: '支出', value: 'expense' },
  { label: '收入', value: 'income' },
];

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
        errorSummary.value = '找不到这条记录，可能已被删除';
        return;
      }
      form.type = found.type;
      form.amount = centsToDecimalString(found.amountCents);
      form.categoryId = found.categoryId;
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
    errorSummary.value = error instanceof ApiError ? error.message : '加载表单失败';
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
      const res = await updateTransaction(editingId.value, {
        version: currentVersion.value,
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
    } else {
      const res = await createTransaction({
        id: clientMutationId.value,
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
      title: '放弃当前修改？',
      message: '已填写的内容尚未保存，确认离开吗？',
      confirmLabel: '放弃并返回',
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
          返回
        </el-button>
        <div>
          <p class="eyebrow">{{ isEditMode ? 'EDIT ENTRY' : 'NEW ENTRY' }}</p>
          <h1 class="page-title">{{ isEditMode ? '编辑记录' : '记一笔' }}</h1>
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
            刷新最新数据
          </el-button>
        </div>

        <div v-if="sessionExpired" class="row-wrap">
          <RouterLink to="/login">
            <el-button size="small" type="primary">前往重新登录</el-button>
          </RouterLink>
        </div>

        <el-form label-position="top" @submit.prevent="handleSubmit(false)">
          <el-form-item label="收支类型">
            <el-segmented
              :model-value="form.type"
              :options="typeOptions"
              @change="handleTypeChange"
            />
          </el-form-item>

          <el-form-item label="金额（元）" required :error="fieldErrorMap.amount">
            <el-input
              v-model="form.amount"
              size="large"
              inputmode="decimal"
              placeholder="0.00"
              class="mono amount-el-input"
            >
              <template #prefix><span class="mono currency-prefix">¥</span></template>
            </el-input>
          </el-form-item>

          <el-form-item label="分类" required :error="fieldErrorMap.category">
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
              />
            </el-form-item>

            <el-form-item :error="fieldErrorMap.note">
              <template #label>
                <div class="row-between label-full">
                  <span>备注（选填）</span>
                  <span class="field-hint mono">{{ noteCharCount }}/{{ MAX_NOTE_LENGTH }}</span>
                </div>
              </template>
              <el-input v-model="form.note" placeholder="例如：午饭、地铁、买菜" clearable />
            </el-form-item>
          </div>

          <div class="row-wrap form-actions">
            <el-button type="primary" native-type="submit" :loading="submitting">保存</el-button>
            <el-button
              v-if="!isEditMode"
              plain
              type="primary"
              :disabled="submitting"
              @click="handleSubmit(true)"
            >
              保存并再记一笔
            </el-button>
            <el-button @click="handleBack">取消</el-button>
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
