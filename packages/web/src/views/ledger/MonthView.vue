<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Wallet,
} from 'lucide-vue-next';
import {
  addMonths,
  buildCalendar,
  isIsoYearMonth,
  type ExpenseBreakdown,
  type TotalsSummary,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { csvExportUrl } from '../../api/csv';
import { fetchMonthTransactions } from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import DonutChart, { type DonutSegment } from '../../components/common/DonutChart.vue';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { calendarWeekdays, categoryLabel, localizeMessage, monthLabel } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useLedgerMember } from './useLedgerMember';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const { locale, t } = useI18n();
const { formatMoney } = useMoney();

const currentMonthLimit = computed(() => auth.today.slice(0, 7));
const currentMonth = computed({
  get() {
    const month = route.query.month;
    return isIsoYearMonth(month) && month <= currentMonthLimit.value ? month : currentMonthLimit.value;
  },
  set(month: string) {
    void router.replace({ query: { ...route.query, month } });
  },
});
const selectedMemberId = useLedgerMember();
const loading = ref(false);
const loadError = ref('');

const totals = ref<TotalsSummary>({ income: 0, expense: 0, balance: 0 });
const breakdown = ref<ExpenseBreakdown>({ total: 0, rows: [] });
const activeDates = ref<Set<string>>(new Set());

const weekdays = computed(() => calendarWeekdays());
const chartColors = ['#0051d5', '#069669', '#0b1c30', '#316bf3', '#e11d48', '#64748b'];

const calendarCells = computed(() => buildCalendar(currentMonth.value));
const canGoNext = computed(() => currentMonth.value < currentMonthLimit.value);
const monthTitle = computed(() => monthLabel(currentMonth.value, auth.today));
const hasAnyRecordsInMonth = computed(
  () => totals.value.income > 0 || totals.value.expense > 0 || activeDates.value.size > 0,
);

const savingsRate = computed(() => {
  if (totals.value.income <= 0) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round((totals.value.balance * 100) / totals.value.income)),
  );
});

const breakdownSegments = computed<DonutSegment[]>(() =>
  breakdown.value.rows.slice(0, 6).map((row, index) => ({
    key: row.id,
    label: categoryLabel(row.name),
    cents: row.cents,
    percent: row.percent,
    color: chartColors[index % chartColors.length] ?? '#0051d5',
  })),
);

function disableFutureMonth(time: Date): boolean {
  const ym = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}`;
  return ym > currentMonthLimit.value;
}

let request = 0;
async function loadMonth() {
  const id = ++request;
  loading.value = true;
  loadError.value = '';
  try {
    const res = await fetchMonthTransactions({
      month: currentMonth.value,
      memberId: selectedMemberId.value || undefined,
    });
    if (id !== request) return;
    auth.setToday(res.today);
    totals.value = res.totals;
    breakdown.value = res.expenseBreakdown;
    activeDates.value = new Set(res.activeDates);
  } catch (error) {
    if (id === request) loadError.value = error instanceof ApiError ? error.message : t('month.loadError');
  } finally {
    if (id === request) loading.value = false;
  }
}

function shiftMonth(delta: number) {
  const next = addMonths(currentMonth.value, delta);
  if (next > currentMonthLimit.value) return;
  currentMonth.value = next;
}

function openDay(isoDate: string) {
  if (isoDate > auth.today) return;
  void router.push({
    path: '/ledger',
    query: { date: isoDate === auth.today ? undefined : isoDate, memberId: selectedMemberId.value || undefined },
  });
}

function triggerCsvExport() {
  window.location.href = csvExportUrl(locale.value);
}

watch([currentMonth, selectedMemberId, () => modals.ledgerVersion], () => {
  void loadMonth();
});

onMounted(async () => {
  await Promise.all([dict.loadMembers(), loadMonth()]);
});
</script>

<template>
  <section class="stack-lg">
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ t('month.eyebrow') }}</p>
        <h1 class="page-title">{{ monthTitle }}</h1>
      </div>

      <div class="row-wrap">
        <div class="month-stepper">
          <el-button size="small" plain :aria-label="t('month.prevMonth')" @click="shiftMonth(-1)">
            <ChevronLeft :size="16" :stroke-width="2" />
          </el-button>
          <el-date-picker
            v-model="currentMonth"
            size="small"
            type="month"
            value-format="YYYY-MM"
            format="YYYY-MM"
            :clearable="false"
            :disabled-date="disableFutureMonth"
            style="width: 122px"
          />
          <el-button
            size="small"
            plain
            :disabled="!canGoNext"
            :aria-label="t('month.nextMonth')"
            @click="shiftMonth(1)"
          >
            <ChevronRight :size="16" :stroke-width="2" />
          </el-button>
        </div>

        <el-button
          v-if="!isDemo"
          type="primary"
          :disabled="!hasAnyRecordsInMonth"
          :title="hasAnyRecordsInMonth ? t('month.exportTooltip') : t('month.exportEmptyTooltip')"
          @click="triggerCsvExport"
        >
          <Download :size="15" :stroke-width="1.75" class="btn-ico" />
          {{ t('month.exportCsv') }}
        </el-button>
      </div>
    </header>

    <!-- ==================== MOBILE H5 HERO ==================== -->
    <div class="mobile-only hero-dark-card">
      <div class="row-between">
        <span class="hero-kicker">{{ t('month.h5SavingsTitle') }}</span>
        <span class="hero-pill mono">{{ currentMonth }}</span>
      </div>
      <div class="h5-ring-row">
        <el-progress
          type="circle"
          :percentage="savingsRate"
          :width="84"
          :stroke-width="7"
          color="#6ee7b7"
        >
          <template #default>
            <div class="dark-ring-text">
              <strong class="mono">{{ savingsRate }}%</strong>
              <span>{{ t('month.savingsLabel') }}</span>
            </div>
          </template>
        </el-progress>

        <div class="h5-ring-metrics">
          <div class="h5-ring-line">
            <span>{{ t('month.inflow') }}</span>
            <strong class="mono hero-emerald">{{ formatMoney(totals.income) }}</strong>
          </div>
          <div class="h5-ring-line">
            <span>{{ t('month.outflow') }}</span>
            <strong class="mono hero-expense">{{ formatMoney(totals.expense) }}</strong>
          </div>
          <div class="h5-ring-line">
            <span>{{ t('month.activeDays') }}</span>
            <strong class="mono">{{ t('month.daysUnit', { count: activeDates.size }) }}</strong>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== PC 4 KPI CARDS ==================== -->
    <div class="desktop-only metrics-grid-4">
      <div class="metric-card">
        <div class="ring-kpi-inner">
          <el-progress
            type="circle"
            :percentage="savingsRate"
            :width="68"
            :stroke-width="7"
            color="#0051d5"
          >
            <template #default>
              <span class="mono ring-sm-val">{{ savingsRate }}%</span>
            </template>
          </el-progress>
          <div class="stack-xs">
            <span class="metric-label">{{ t('overview.monthlySavingsRate') }}</span>
            <strong class="ring-status">
              {{ totals.balance >= 0 ? t('month.healthyCashflow') : t('month.overspent') }}
            </strong>
            <span class="field-hint">
              {{ t('month.activeDaysShort', { count: activeDates.size }) }}
            </span>
          </div>
        </div>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">{{ t('month.inflowLabel') }}</span>
          <span class="metric-icon metric-icon-emerald">
            <ArrowDownLeft :size="16" :stroke-width="2" />
          </span>
        </div>
        <AmountText :cents="totals.income" mode="income" class="metric-value" />
        <span class="field-hint">{{ t('month.inflowHint') }}</span>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">{{ t('month.outflowLabel') }}</span>
          <span class="metric-icon metric-icon-rose">
            <ArrowUpRight :size="16" :stroke-width="2" />
          </span>
        </div>
        <AmountText :cents="totals.expense" mode="plain" class="metric-value" />
        <span class="field-hint">
          {{ t('month.outflowHint', { count: breakdown.rows.length }) }}
        </span>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">{{ t('month.balanceLabel') }}</span>
          <span class="metric-icon metric-icon-blue">
            <Wallet :size="16" :stroke-width="1.75" />
          </span>
        </div>
        <AmountText :cents="totals.balance" mode="balance" class="metric-value" />
        <span class="field-hint">{{ t('month.balanceHint') }}</span>
      </div>
    </div>

    <MemberFilterBar
      v-if="dict.members.length > 1"
      v-model="selectedMemberId"
      :members="dict.members"
    />

    <el-alert
      v-if="loadError"
      type="error"
      :title="localizeMessage(loadError)"
      show-icon
      :closable="false"
    />

    <!-- ==================== CALENDAR + DONUT ANALYTICS ==================== -->
    <div class="month-grid">
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <div>
              <h2 class="section-title">{{ t('month.calendarTitle') }}</h2>
              <p class="field-hint">{{ t('month.calendarHint') }}</p>
            </div>
            <el-tag size="small" effect="light" round>
              {{ t('month.activeDaysTag', { count: activeDates.size }) }}
            </el-tag>
          </div>

          <div class="calendar-weekdays">
            <span v-for="day in weekdays" :key="day" class="weekday-cell">{{ day }}</span>
          </div>

          <div class="calendar-grid">
            <template v-for="(cell, idx) in calendarCells" :key="cell ?? `blank-${idx}`">
              <span v-if="!cell" class="cal-blank" />
              <button
                v-else
                type="button"
                class="cal-day mono"
                :class="{
                  'is-today': cell === auth.today,
                  'has-record': activeDates.has(cell),
                  'is-future': cell > auth.today,
                }"
                :disabled="cell > auth.today"
                @click="openDay(cell)"
              >
                <span>{{ Number(cell.slice(8, 10)) }}</span>
                <span v-if="activeDates.has(cell)" class="cal-dot" />
              </button>
            </template>
          </div>
        </div>
      </el-card>

      <el-card shadow="never">
        <div v-if="breakdown.total > 0" class="stack-md">
          <div class="row-between">
            <div>
              <h2 class="section-title">{{ t('month.donutTitle') }}</h2>
              <p class="field-hint">{{ t('month.donutHint') }}</p>
            </div>
            <AmountText :cents="breakdown.total" mode="plain" class="breakdown-total" />
          </div>

          <DonutChart
            :segments="breakdownSegments"
            :center-label="t('month.donutCenter')"
            :center-value="t('month.categoriesCount', { count: breakdown.rows.length })"
          />
        </div>
        <el-empty
          v-else-if="!loading"
          :description="t('month.noExpenseBreakdown')"
          :image-size="64"
        />
        <el-skeleton v-else :rows="4" animated />
      </el-card>
    </div>

    <!-- ==================== EXPENSE BREAKDOWN DETAIL TABLE ==================== -->
    <el-card v-if="breakdown.total > 0" shadow="never">
      <div class="stack-md">
        <div class="row-between">
          <h2 class="section-title">{{ t('month.detailTableTitle') }}</h2>
          <el-tag size="small" type="info" effect="plain" round>
            {{ t('month.itemsCount', { count: breakdown.rows.length }) }}
          </el-tag>
        </div>

        <el-table :data="breakdown.rows" style="width: 100%">
          <el-table-column :label="t('month.colCategory')" min-width="140">
            <template #default="{ row, $index }">
              <div class="row-wrap">
                <span
                  class="cat-dot"
                  :style="{ background: chartColors[$index % chartColors.length] }"
                />
                <strong>{{ categoryLabel(row.name) }}</strong>
              </div>
            </template>
          </el-table-column>
          <el-table-column :label="t('month.colProgress')" min-width="200">
            <template #default="{ row, $index }">
              <el-progress
                :percentage="Math.min(100, Math.max(2, row.percent))"
                :color="chartColors[$index % chartColors.length]"
                :show-text="false"
                :stroke-width="7"
              />
            </template>
          </el-table-column>
          <el-table-column :label="t('month.colShare')" align="right" width="90">
            <template #default="{ row }">
              <span class="mono muted-pct">{{ row.percent }}%</span>
            </template>
          </el-table-column>
          <el-table-column :label="t('month.colAmount')" align="right" width="140">
            <template #default="{ row }">
              <AmountText :cents="row.cents" mode="plain" class="breakdown-amount" />
            </template>
          </el-table-column>
        </el-table>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.month-stepper {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.btn-ico {
  margin-right: 4px;
}

.hero-kicker {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}

.hero-pill {
  padding: 0.15rem 0.55rem;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.12);
  font-size: 11px;
}

.h5-ring-row {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.dark-ring-text {
  display: flex;
  flex-direction: column;
  align-items: center;
  color: #ffffff;
}

.dark-ring-text strong {
  font-size: 16px;
}

.dark-ring-text span {
  font-size: 10px;
  color: rgba(255, 255, 255, 0.7);
}

.h5-ring-metrics {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.h5-ring-line {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  overflow-wrap: anywhere;
  justify-content: space-between;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.78);
}

.hero-emerald {
  color: #6ee7b7;
}

.hero-expense {
  color: #fda4af;
}

.ring-kpi-inner {
  display: flex;
  align-items: center;
  gap: 0.85rem;
}

.ring-sm-val {
  font-size: 14px;
  font-weight: 700;
  color: var(--color-ink);
}

.ring-status {
  font-size: 15px;
  color: var(--color-ink);
}

.month-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1.1rem;
}

@media (min-width: 1024px) {
  .month-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    gap: 1.25rem;
    align-items: start;
  }
}

.calendar-weekdays,
.calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 0.35rem;
}

.weekday-cell {
  text-align: center;
  font-size: 12px;
  color: var(--color-muted);
  padding-bottom: 0.25rem;
}

.cal-blank {
  height: 40px;
}

.cal-day {
  position: relative;
  height: 40px;
  border-radius: var(--radius-control);
  border: 1px solid transparent;
  background: var(--color-canvas);
  color: var(--color-ink);
  font-size: 13px;
  font-weight: 500;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.cal-day:hover:not(:disabled) {
  border-color: var(--color-accent-bright);
  background: var(--color-surface);
}

.cal-day.is-today {
  border-color: var(--color-accent);
  color: var(--color-accent);
  font-weight: 700;
}

.cal-day.has-record {
  background: var(--color-surface-low);
}

.cal-day.is-future {
  opacity: 0.35;
  cursor: not-allowed;
}

.cal-dot {
  width: 5px;
  height: 5px;
  border-radius: 9999px;
  background: var(--color-accent);
}

.breakdown-total {
  font-size: 15px;
  font-weight: 700;
}

.cat-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
}

.muted-pct {
  color: var(--color-muted);
}

.breakdown-amount {
  font-size: 14px;
  font-weight: 700;
}
</style>
