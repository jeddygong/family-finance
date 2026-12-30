<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-vue-next';
import {
  MESSAGES,
  addDays,
  isIsoDate,
  minRecordDate,
  preferredCategoryId,
  selectableCategories,
  validateTransactionDraft,
  type ExpenseBreakdown,
  type TotalsSummary,
  type TransactionType,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { csvExportUrl } from '../../api/csv';
import {
  createTransaction,
  deleteTransaction,
  fetchDayTransactions,
  fetchMonthTransactions,
  restoreTransaction,
  type EnrichedTransaction,
} from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import TransactionRow from '../../components/business/TransactionRow.vue';
import TransactionAccountField from '../../components/business/TransactionAccountField.vue';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import {
  categoryLabel,
  dayLabel,
  daySubtitle,
  demoAwareLabel,
  localizeMessage,
  txTypeLabel,
} from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';
import { useUndoStore } from '../../stores/undo';
import { useLedgerMember } from './useLedgerMember';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();
const undo = useUndoStore();
const { locale, t } = useI18n();
const { formatMoney, currencySymbol, currencyCode, amountPlaceholder, amountInputMode } = useMoney();

const currentDate = ref(
  typeof route.query.date === 'string' && isIsoDate(route.query.date)
    ? route.query.date
    : auth.today,
);
const selectedMemberId = useLedgerMember();
const searchKeyword = ref('');
const loading = ref(false);
const loadError = ref('');
const items = ref<EnrichedTransaction[]>([]);
const totals = ref<TotalsSummary>({ income: 0, expense: 0, balance: 0 });
const monthBreakdown = ref<ExpenseBreakdown>({ total: 0, rows: [] });

// Inline Quick Entry Console
const quickMutationId = ref(crypto.randomUUID());
const quickSubmitting = ref(false);
const quickError = ref('');
const quickForm = reactive({
  type: 'expense' as TransactionType,
  amount: '',
  categoryId: '',
  accountId: null as string | null,
  date: currentDate.value,
  note: '',
});

const typeOptions = computed(() => [
  { label: txTypeLabel('expense'), value: 'expense' },
  { label: txTypeLabel('income'), value: 'income' },
]);

const quickCategories = computed(() => selectableCategories(dict.categories, quickForm.type));
const canGoNext = computed(() => currentDate.value < auth.today);
const canGoPrev = computed(() => currentDate.value > minRecordDate(auth.today));
const headingTitle = computed(() => dayLabel(currentDate.value, auth.today));
const headingSubtitle = computed(() => daySubtitle(currentDate.value, auth.today));

const filteredItems = computed(() => {
  const q = searchKeyword.value.trim().toLowerCase();
  if (!q) return items.value;
  return items.value.filter(
    (item) =>
      item.categoryName.toLowerCase().includes(q) ||
      categoryLabel(item.categoryName).toLowerCase().includes(q) ||
      (item.accountName && demoAwareLabel(item.accountName).toLowerCase().includes(q)) ||
      item.note.toLowerCase().includes(q) ||
      demoAwareLabel(item.note).toLowerCase().includes(q) ||
      item.createdByNickname.toLowerCase().includes(q) ||
      demoAwareLabel(item.createdByNickname).toLowerCase().includes(q),
  );
});

function disableOutOfRangeDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today || iso < minRecordDate(auth.today);
}

function pickDefaultQuickCategory(type: TransactionType): string {
  const lastId =
    type === 'expense'
      ? auth.preferences?.lastExpenseCategoryId
      : auth.preferences?.lastIncomeCategoryId;
  return preferredCategoryId(dict.categories, type, lastId);
}

function handleQuickTypeChange(nextType: string | number) {
  const typed = nextType === 'income' ? 'income' : 'expense';
  quickForm.type = typed;
  quickForm.categoryId = pickDefaultQuickCategory(typed);
}

async function handleQuickSave() {
  quickError.value = '';
  const errors = validateTransactionDraft(quickForm, {
    mode: 'create',
    today: auth.today,
    currency: currencyCode.value,
    categories: dict.categories,
  });
  if (errors.length > 0 || !quickForm.accountId) {
    quickError.value = errors[0]?.message ?? t('common.checkInput');
    return;
  }

  quickSubmitting.value = true;
  try {
    await createTransaction({
      id: quickMutationId.value,
      accountId: quickForm.accountId,
      type: quickForm.type,
      amount: quickForm.amount,
      categoryId: quickForm.categoryId,
      date: quickForm.date,
      note: quickForm.note,
    });
    auth.patchLastCategory(quickForm.type, quickForm.categoryId);
    quickMutationId.value = crypto.randomUUID();
    quickForm.amount = '';
    quickForm.accountId = null;
    quickForm.note = '';
    ui.showToast(MESSAGES.savedToast, 'success');
    if (quickForm.date !== currentDate.value) {
      currentDate.value = quickForm.date;
    } else {
      await loadDayAndMonth();
    }
  } catch (error) {
    quickError.value =
      error instanceof ApiError
        ? error.status === 401
          ? MESSAGES.sessionExpiredOnSave
          : error.message
        : MESSAGES.networkSaveFailed;
  } finally {
    quickSubmitting.value = false;
  }
}

let request = 0;
async function loadDayAndMonth() {
  const id = ++request;
  loading.value = true;
  loadError.value = '';
  try {
    const [dayRes, monthRes] = await Promise.all([
      fetchDayTransactions({
        date: currentDate.value,
        memberId: selectedMemberId.value || undefined,
      }),
      fetchMonthTransactions({
        month: currentDate.value.slice(0, 7),
        memberId: selectedMemberId.value || undefined,
      }),
    ]);
    if (id !== request) return;
    auth.setToday(dayRes.today);
    currentDate.value = dayRes.date;
    totals.value = dayRes.totals;
    items.value = dayRes.items;
    monthBreakdown.value = monthRes.expenseBreakdown;
  } catch (error) {
    if (id === request) loadError.value = error instanceof ApiError ? error.message : t('ledger.loadError');
  } finally {
    if (id === request) loading.value = false;
  }
}

function shiftDate(delta: number) {
  const next = addDays(currentDate.value, delta);
  if (next > auth.today || next < minRecordDate(auth.today)) return;
  currentDate.value = next;
  quickForm.date = next;
  void router.replace({
    path: '/ledger',
    query: { date: next === auth.today ? undefined : next, memberId: selectedMemberId.value || undefined },
  });
}

function jumpToToday() {
  currentDate.value = auth.today;
  quickForm.date = auth.today;
  void router.replace({ path: '/ledger', query: { memberId: selectedMemberId.value || undefined } });
}

function handleEdit(item: EnrichedTransaction) {
  modals.openTransactionEdit(item);
}

async function handleDelete(item: EnrichedTransaction) {
  const confirmed = await ui.confirm({
    title: t('ledger.deleteTitle'),
    message: t('ledger.deleteMessage', { category: categoryLabel(item.categoryName) }),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteTransaction(item.id);
    await loadDayAndMonth();
    undo.show({
      message: t('ledger.deletedToast'),
      onRestore: async () => {
        await restoreTransaction(item.id);
        modals.notifyLedgerChanged();
      },
    });
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.deleteFailed'), 'error');
  }
}

function exportCsv() {
  window.location.href = csvExportUrl(locale.value, selectedMemberId.value);
}

watch([currentDate, selectedMemberId, () => modals.ledgerVersion], ([date, member], [oldDate, previous]) => {
  if (member !== previous) {
    items.value = [];
    totals.value = { income: 0, expense: 0, balance: 0 };
    monthBreakdown.value = { total: 0, rows: [] };
  }
  if (date !== oldDate) quickForm.date = date;
  void loadDayAndMonth();
});

watch(
  () => route.query.date,
  (nextDate) => {
    if (typeof nextDate === 'string' && isIsoDate(nextDate) && nextDate !== currentDate.value) {
      currentDate.value = nextDate;
    }
  },
);

onMounted(async () => {
  await Promise.all([dict.loadMembers(), dict.loadCategories(), loadDayAndMonth()]);
  quickForm.categoryId = pickDefaultQuickCategory(quickForm.type);
});
</script>

<template>
  <section class="stack-lg">
    <MemberFilterBar
      v-model="selectedMemberId"
      :members="dict.members"
      :label="t('holdingCreate.ownerLabel')"
      :hint="t('ledger.recorderHint')"
    />
    <!-- ==================== MOBILE H5 HERO + QUICK CATEGORY GRID ==================== -->
    <div class="mobile-only stack-md">
      <div class="row-between">
        <div class="date-stepper">
          <el-button
            size="small"
            plain
            :disabled="!canGoPrev"
            :aria-label="t('ledger.prevDay')"
            @click="shiftDate(-1)"
          >
            <ChevronLeft :size="15" :stroke-width="2" />
          </el-button>
          <span class="h5-date-label">{{ headingTitle }} · {{ currentDate.slice(5) }}</span>
          <el-button
            size="small"
            plain
            :disabled="!canGoNext"
            :aria-label="t('ledger.nextDay')"
            @click="shiftDate(1)"
          >
            <ChevronRight :size="15" :stroke-width="2" />
          </el-button>
        </div>
        <el-button
          v-if="currentDate !== auth.today"
          size="small"
          type="primary"
          plain
          round
          @click="jumpToToday"
        >
          {{ t('ledger.backToToday') }}
        </el-button>
      </div>

      <div class="hero-dark-card">
        <div class="row-between">
          <span class="hero-kicker">{{ headingSubtitle }}</span>
          <span class="hero-count">{{ t('ledger.entriesCount', { count: items.length }) }}</span>
        </div>
        <div class="mobile-amounts">
          <div>
            <span class="hero-kicker">{{ t('ledger.dayExpense') }}</span>
            <strong class="hero-day-val hero-expense mono">{{ formatMoney(totals.expense) }}</strong>
          </div>
          <div>
            <span class="hero-kicker">{{ t('ledger.dayIncome') }}</span>
            <strong class="hero-day-val hero-emerald mono">{{ formatMoney(totals.income) }}</strong>
          </div>
          <div>
            <span class="hero-kicker">{{ t('ledger.dayBalance') }}</span>
            <strong class="hero-day-val mono">{{ formatMoney(totals.balance) }}</strong>
          </div>
        </div>
      </div>

      <el-card shadow="never">
        <div class="stack-sm">
          <div class="row-between">
            <span class="accent-bar-title">{{ t('ledger.quickEntry') }}</span>
            <el-button
              link
              type="primary"
              @click="modals.openTransactionCreate({ date: currentDate })"
            >
              {{ t('ledger.openModal') }}
            </el-button>
          </div>
          <div class="h5-quick-cats">
            <button
              v-for="cat in quickCategories.slice(0, 4)"
              :key="cat.id"
              type="button"
              class="h5-cat-tile"
              @click="
                modals.openTransactionCreate({
                  date: currentDate,
                  type: quickForm.type,
                  categoryId: cat.id,
                })
              "
            >
              <span class="h5-cat-dot">{{ categoryLabel(cat.name).slice(0, 1) }}</span>
              <span class="h5-cat-name">{{ categoryLabel(cat.name) }}</span>
            </button>
          </div>
        </div>
      </el-card>
    </div>

    <!-- ==================== PC TOP 4 KPI CARDS & INLINE CONSOLE ==================== -->
    <div class="desktop-only stack-lg">
      <div class="metrics-grid-4">
        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('ledger.dayExpenseTitle', { day: headingTitle }) }}</span>
            <el-tag size="small" type="danger" effect="light" round>
              {{ t('ledger.entriesCount', { count: items.filter((i) => i.type === 'expense').length }) }}
            </el-tag>
          </div>
          <AmountText :cents="totals.expense" mode="plain" class="metric-value" />
          <el-progress :percentage="100" status="exception" :show-text="false" :stroke-width="5" />
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('ledger.dayIncomeTitle', { day: headingTitle }) }}</span>
            <el-tag size="small" type="success" effect="light" round>
              {{ t('ledger.entriesCount', { count: items.filter((i) => i.type === 'income').length }) }}
            </el-tag>
          </div>
          <AmountText :cents="totals.income" mode="income" class="metric-value" />
          <el-progress :percentage="100" status="success" :show-text="false" :stroke-width="5" />
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('ledger.dayBalanceTitle', { day: headingTitle }) }}</span>
            <el-tag size="small" effect="light" round class="mono">{{ currentDate }}</el-tag>
          </div>
          <AmountText :cents="totals.balance" mode="balance" class="metric-value" />
          <span class="field-hint">{{ headingSubtitle }}</span>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('ledger.topCategories') }}</span>
            <RouterLink
              :to="{ path: '/month', query: { month: currentDate.slice(0, 7), memberId: selectedMemberId || undefined } }"
              class="mini-link"
            >{{ t('ledger.allBreakdown') }}</RouterLink>
          </div>
          <div v-if="monthBreakdown.rows.length === 0" class="field-hint">
            {{ t('ledger.noMonthExpense') }}
          </div>
          <div v-else class="top-cats-mini">
            <div v-for="row in monthBreakdown.rows.slice(0, 3)" :key="row.id" class="top-cat-line">
              <span class="top-cat-label">
                {{ categoryLabel(row.name) }} ({{ formatMoney(row.cents) }})
              </span>
              <span class="mono top-cat-pct">{{ row.percent }}%</span>
            </div>
          </div>
        </div>
      </div>

      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <div class="row-wrap">
              <h2 class="accent-bar-title">{{ t('ledger.inlineConsole') }}</h2>
              <el-segmented
                :model-value="quickForm.type"
                :options="typeOptions"
                @change="handleQuickTypeChange"
              />
            </div>
            <el-button
              link
              type="primary"
              @click="modals.openTransactionCreate({ date: currentDate })"
            >
              {{ t('ledger.openModal') }}
            </el-button>
          </div>

          <FieldErrors :summary="quickError" />

          <el-form label-position="top" class="console-grid" @submit.prevent="handleQuickSave">
            <el-form-item :label="t('common.amountWithCurrency')" class="no-mb">
              <el-input
                v-model="quickForm.amount"
                :inputmode="amountInputMode"
                :placeholder="amountPlaceholder"
                class="mono"
              >
                <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
              </el-input>
            </el-form-item>

            <el-form-item :label="t('ledger.category')" class="no-mb">
              <el-select v-model="quickForm.categoryId" style="width: 100%">
                <el-option
                  v-for="cat in quickCategories"
                  :key="cat.id"
                  :label="categoryLabel(cat.name)"
                  :value="cat.id"
                />
              </el-select>
            </el-form-item>

            <el-form-item :label="t('ledger.txDate')" class="no-mb">
              <el-date-picker
                v-model="quickForm.date"
                type="date"
                value-format="YYYY-MM-DD"
                format="YYYY-MM-DD"
                :clearable="false"
                :disabled-date="disableOutOfRangeDate"
              />
            </el-form-item>

            <TransactionAccountField v-model="quickForm.accountId" :date="quickForm.date" required compact />

            <el-form-item :label="t('common.optionalNote')" class="no-mb">
              <el-input
                v-model="quickForm.note"
                :placeholder="t('ledger.notePlaceholder')"
                clearable
              />
            </el-form-item>

            <div class="console-submit">
              <el-button
                type="primary"
                native-type="submit"
                :loading="quickSubmitting"
                :disabled="!quickForm.accountId"
                class="btn-block"
              >
                <Check :size="15" :stroke-width="2.2" class="btn-ico" />
                {{ t('ledger.quickSave') }}
              </el-button>
            </div>
          </el-form>

          <div class="quick-chip-bar">
            <span class="field-hint">{{ t('ledger.quickCategories') }}</span>
            <el-check-tag
              v-for="cat in quickCategories.slice(0, 8)"
              :key="cat.id"
              :checked="quickForm.categoryId === cat.id"
              @change="quickForm.categoryId = cat.id"
            >
              {{ categoryLabel(cat.name) }}
            </el-check-tag>
          </div>
        </div>
      </el-card>
    </div>

    <el-alert
      v-if="loadError"
      type="error"
      :title="localizeMessage(loadError)"
      show-icon
      :closable="false"
    />

    <!-- ==================== FILTER TOOLBAR & LEDGER TABLE ==================== -->
    <el-card shadow="never">
      <div class="stack-md">
        <div class="toolbar row-between">
          <div class="desktop-only date-stepper">
            <el-button size="small" plain :disabled="!canGoPrev" @click="shiftDate(-1)">
              <ChevronLeft :size="15" :stroke-width="2" />
            </el-button>
            <el-button
              size="small"
              :type="currentDate === auth.today ? 'primary' : 'default'"
              :plain="currentDate !== auth.today"
              @click="jumpToToday"
            >
              {{ t('common.today') }}
            </el-button>
            <el-button size="small" plain :disabled="!canGoNext" @click="shiftDate(1)">
              <ChevronRight :size="15" :stroke-width="2" />
            </el-button>
            <el-date-picker
              v-model="currentDate"
              size="small"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableOutOfRangeDate"
              style="width: 142px"
            />
          </div>

          <div class="row-wrap">
            <el-input
              v-model="searchKeyword"
              size="small"
              clearable
              :placeholder="t('ledger.searchPlaceholder')"
              style="width: 225px"
            >
              <template #prefix>
                <Search :size="14" :stroke-width="1.75" />
              </template>
            </el-input>
            <el-button
              v-if="!isDemo"
              size="small"
              plain
              type="primary"
              class="desktop-only"
              @click="exportCsv"
            >
              <Download :size="14" :stroke-width="1.75" class="btn-ico" />
              {{ t('ledger.exportDetails') }}
            </el-button>
          </div>
        </div>

        <el-skeleton v-if="loading && items.length === 0" :rows="4" animated />

        <el-empty
          v-else-if="filteredItems.length === 0"
          :description="t('ledger.emptyDay')"
          :image-size="72"
        >
          <el-button type="primary" @click="modals.openTransactionCreate({ date: currentDate })">
            <Plus :size="15" :stroke-width="2" class="btn-ico" />
            {{ t('nav.quickAdd') }}
          </el-button>
        </el-empty>

        <template v-else>
          <!-- PC Element Plus Table -->
          <div class="desktop-only">
            <el-table :data="filteredItems" style="width: 100%">
              <el-table-column :label="t('ledger.colDateTime')" width="165">
                <template #default="{ row }">
                  <span class="mono muted-cell">
                    {{ row.occurredOn }} {{ row.occurredAt.slice(11, 16) }}
                  </span>
                </template>
              </el-table-column>

              <el-table-column :label="t('ledger.colType')" width="110">
                <template #default="{ row }">
                  <el-tag
                    size="small"
                    effect="light"
                    round
                    :type="row.type === 'income' ? 'success' : 'danger'"
                  >
                    <ArrowDownLeft
                      v-if="row.type === 'income'"
                      :size="11"
                      :stroke-width="2"
                      class="tag-ico"
                    />
                    <ArrowUpRight v-else :size="11" :stroke-width="2" class="tag-ico" />
                    {{ txTypeLabel(row.type) }}
                  </el-tag>
                </template>
              </el-table-column>

              <el-table-column prop="categoryName" :label="t('ledger.colCategory')" min-width="115">
                <template #default="{ row }">
                  <strong>{{ categoryLabel(row.categoryName) }}</strong>
                  <div v-if="row.accountName" class="muted-cell">{{ demoAwareLabel(row.accountName) }}</div>
                </template>
              </el-table-column>

              <el-table-column :label="t('ledger.colMember')" width="135">
                <template #default="{ row }">
                  <el-tag size="small" type="info" effect="plain" round>
                    {{ demoAwareLabel(row.createdByNickname) }}
                    <template v-if="row.createdByStatus === 'removed'">
                      {{ t('common.removedSuffix') }}
                    </template>
                  </el-tag>
                </template>
              </el-table-column>

              <el-table-column :label="t('ledger.colNote')" min-width="180" show-overflow-tooltip>
                <template #default="{ row }">
                  <span class="muted-cell">{{ demoAwareLabel(row.note) || '—' }}</span>
                </template>
              </el-table-column>

              <el-table-column :label="t('ledger.colAmount')" align="right" width="145">
                <template #default="{ row }">
                  <AmountText
                    :cents="row.amountCents"
                    :mode="row.type === 'income' ? 'income' : 'expense'"
                    class="table-tx-amt"
                  />
                </template>
              </el-table-column>

              <el-table-column :label="t('ledger.colActions')" align="center" width="105">
                <template #default="{ row }">
                  <div v-if="row.canEdit" class="row-actions">
                    <el-button
                      text
                      circle
                      size="small"
                      :aria-label="t('common.edit')"
                      @click="handleEdit(row as EnrichedTransaction)"
                    >
                      <Pencil :size="15" :stroke-width="1.75" />
                    </el-button>
                    <el-button
                      text
                      circle
                      size="small"
                      type="danger"
                      :aria-label="t('common.delete')"
                      @click="handleDelete(row as EnrichedTransaction)"
                    >
                      <Trash2 :size="15" :stroke-width="1.75" />
                    </el-button>
                  </div>
                  <span v-else class="field-hint">{{ t('common.readOnly') }}</span>
                </template>
              </el-table-column>
            </el-table>
          </div>

          <!-- Mobile List -->
          <div class="mobile-only mobile-tx-list">
            <TransactionRow
              v-for="item in filteredItems"
              :key="item.id"
              :item="item"
              @edit="handleEdit"
              @delete="handleDelete"
            />
          </div>

          <div class="table-footer row-between">
            <span class="field-hint">
              {{ t('ledger.totalCountPrefix') }}<strong class="mono">{{ filteredItems.length }}</strong
              >{{ t('ledger.totalCountSuffix') }}
            </span>
            <div class="row-wrap footer-totals">
              <span>
                {{ t('ledger.subtotalExpense') }}
                <AmountText :cents="totals.expense" mode="expense" class="foot-amt" />
              </span>
              <span>
                {{ t('ledger.subtotalIncome') }}
                <AmountText :cents="totals.income" mode="income" class="foot-amt" />
              </span>
              <span>
                {{ t('ledger.subtotalBalance') }}
                <AmountText :cents="totals.balance" mode="balance" class="foot-amt" />
              </span>
            </div>
          </div>
        </template>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.date-stepper {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.h5-date-label {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-ink);
  padding: 0 0.25rem;
}

.hero-kicker {
  display: block;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.68);
}

.hero-count {
  font-size: 11px;
  padding: 0.15rem 0.55rem;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.12);
}

.hero-day-val {
  font-size: 15px;
  font-weight: 700;
  color: #ffffff;
}

.hero-expense {
  color: #fda4af;
}

.hero-emerald {
  color: #6ee7b7;
}

.h5-quick-cats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.55rem;
}

.h5-cat-tile {
  border: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.35rem;
  padding: 0.65rem 0.25rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-low);
}

.h5-cat-dot {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-accent);
  font-size: 13px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.h5-cat-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink);
}

.mini-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent);
}

.top-cats-mini {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.top-cat-line {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--color-ink-variant);
}

.top-cat-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.top-cat-pct {
  color: var(--color-muted);
}

.console-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(132px, 1fr));
  gap: 0.75rem;
  align-items: end;
}

.no-mb {
  margin-bottom: 0;
}

.console-submit :deep(.el-button) {
  height: 34px;
}

.quick-chip-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
  padding-top: 0.7rem;
  border-top: 1px solid var(--color-divider);
}

.toolbar {
  flex-wrap: wrap;
}

.btn-ico {
  margin-right: 4px;
}

.tag-ico {
  margin-right: 2px;
  vertical-align: -1px;
}

.muted-cell {
  font-size: 12px;
  color: var(--color-muted);
}

.table-tx-amt {
  font-size: 14px;
  font-weight: 700;
}

.row-actions {
  display: inline-flex;
}

.mobile-tx-list {
  margin: 0 -1rem;
}

.table-footer {
  flex-wrap: wrap;
  padding-top: 0.75rem;
  border-top: 1px solid var(--color-divider);
  font-size: 13px;
}

.footer-totals {
  gap: 1rem;
}

.foot-amt {
  font-weight: 700;
}
</style>
