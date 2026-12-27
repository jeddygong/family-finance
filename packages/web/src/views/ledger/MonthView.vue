<script setup lang="ts">
import { isDemo } from '../../demo-mode';
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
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
  describeMonth,
  formatMoney,
  type ExpenseBreakdown,
  type TotalsSummary,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { CSV_EXPORT_URL } from '../../api/csv';
import { fetchMonthTransactions } from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import DonutChart, { type DonutSegment } from '../../components/common/DonutChart.vue';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';

const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();

const currentMonth = ref(auth.today.slice(0, 7));
const selectedMemberId = ref('');
const loading = ref(false);
const loadError = ref('');

const totals = ref<TotalsSummary>({ income: 0, expense: 0, balance: 0 });
const breakdown = ref<ExpenseBreakdown>({ total: 0, rows: [] });
const activeDates = ref<Set<string>>(new Set());

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const chartColors = ['#0051d5', '#069669', '#0b1c30', '#316bf3', '#e11d48', '#64748b'];

const calendarCells = computed(() => buildCalendar(currentMonth.value));
const currentMonthLimit = computed(() => auth.today.slice(0, 7));
const canGoNext = computed(() => currentMonth.value < currentMonthLimit.value);
const monthTitle = computed(() => describeMonth(currentMonth.value, auth.today));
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
    label: row.name,
    cents: row.cents,
    percent: row.percent,
    color: chartColors[index % chartColors.length] ?? '#0051d5',
  })),
);

function disableFutureMonth(time: Date): boolean {
  const ym = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}`;
  return ym > currentMonthLimit.value;
}

async function loadMonth() {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await fetchMonthTransactions({
      month: currentMonth.value,
      memberId: selectedMemberId.value || undefined,
    });
    auth.setToday(res.today);
    totals.value = res.totals;
    breakdown.value = res.expenseBreakdown;
    activeDates.value = new Set(res.activeDates);
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : '加载月概览失败';
  } finally {
    loading.value = false;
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
    query: isoDate === auth.today ? undefined : { date: isoDate },
  });
}

function triggerCsvExport() {
  window.location.href = CSV_EXPORT_URL;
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
        <p class="eyebrow">FAMILY FINANCIAL ANALYTICS · 月度报表</p>
        <h1 class="page-title">{{ monthTitle }}</h1>
      </div>

      <div class="row-wrap">
        <div class="month-stepper">
          <el-button size="small" plain aria-label="上一个月" @click="shiftMonth(-1)">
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
            aria-label="下一个月"
            @click="shiftMonth(1)"
          >
            <ChevronRight :size="16" :stroke-width="2" />
          </el-button>
        </div>

        <el-button
          type="primary"
          v-if="!isDemo"
          :disabled="!hasAnyRecordsInMonth"
          :title="hasAnyRecordsInMonth ? '导出全家收支记录 CSV' : '当前月份没有记录'"
          @click="triggerCsvExport"
        >
          <Download :size="15" :stroke-width="1.75" class="btn-ico" />
          导出 CSV
        </el-button>
      </div>
    </header>

    <!-- ==================== MOBILE H5 HERO ==================== -->
    <div class="mobile-only hero-dark-card">
      <div class="row-between">
        <span class="hero-kicker">月度收支储蓄率</span>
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
              <span>储蓄率</span>
            </div>
          </template>
        </el-progress>

        <div class="h5-ring-metrics">
          <div class="h5-ring-line">
            <span>当月总流入</span>
            <strong class="mono hero-emerald">{{ formatMoney(totals.income) }}</strong>
          </div>
          <div class="h5-ring-line">
            <span>当月总支出</span>
            <strong class="mono hero-expense">{{ formatMoney(totals.expense) }}</strong>
          </div>
          <div class="h5-ring-line">
            <span>有账天数</span>
            <strong class="mono">{{ activeDates.size }} 天</strong>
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
            <span class="metric-label">月度储蓄率</span>
            <strong class="ring-status">
              {{ totals.balance >= 0 ? '现金流健康' : '本月入不敷出' }}
            </strong>
            <span class="field-hint">有账 {{ activeDates.size }} 天</span>
          </div>
        </div>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">当月总流入（收入）</span>
          <span class="metric-icon metric-icon-emerald">
            <ArrowDownLeft :size="16" :stroke-width="2" />
          </span>
        </div>
        <AmountText :cents="totals.income" mode="income" class="metric-value" />
        <span class="field-hint">本月家庭总入账</span>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">当月实际支出</span>
          <span class="metric-icon metric-icon-rose">
            <ArrowUpRight :size="16" :stroke-width="2" />
          </span>
        </div>
        <AmountText :cents="totals.expense" mode="plain" class="metric-value" />
        <span class="field-hint">涉及 {{ breakdown.rows.length }} 个支出分类</span>
      </div>

      <div class="metric-card">
        <div class="metric-top">
          <span class="metric-label">当月净留存结余</span>
          <span class="metric-icon metric-icon-blue">
            <Wallet :size="16" :stroke-width="1.75" />
          </span>
        </div>
        <AmountText :cents="totals.balance" mode="balance" class="metric-value" />
        <span class="field-hint">收入减去支出净额</span>
      </div>
    </div>

    <MemberFilterBar
      v-if="dict.members.length > 1"
      v-model="selectedMemberId"
      :members="dict.members"
    />

    <el-alert v-if="loadError" type="error" :title="loadError" show-icon :closable="false" />

    <!-- ==================== CALENDAR + DONUT ANALYTICS ==================== -->
    <div class="month-grid">
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <div>
              <h2 class="section-title">记账月历</h2>
              <p class="field-hint">点击蓝点日期快速进入该日流水</p>
            </div>
            <el-tag size="small" effect="light" round>{{ activeDates.size }} 天有记录</el-tag>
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
              <h2 class="section-title">支出构成分布</h2>
              <p class="field-hint">按金额降序展示前 6 项核心支出结构</p>
            </div>
            <AmountText :cents="breakdown.total" mode="plain" class="breakdown-total" />
          </div>

          <DonutChart
            :segments="breakdownSegments"
            center-label="月支出"
            :center-value="`${breakdown.rows.length}类`"
          />
        </div>
        <el-empty v-else-if="!loading" description="本月暂无支出构成" :image-size="64" />
        <el-skeleton v-else :rows="4" animated />
      </el-card>
    </div>

    <!-- ==================== EXPENSE BREAKDOWN DETAIL TABLE ==================== -->
    <el-card v-if="breakdown.total > 0" shadow="never">
      <div class="stack-md">
        <div class="row-between">
          <h2 class="section-title">支出分类占比明细</h2>
          <el-tag size="small" type="info" effect="plain" round>
            {{ breakdown.rows.length }} 项科目
          </el-tag>
        </div>

        <el-table :data="breakdown.rows" style="width: 100%">
          <el-table-column label="支出分类" min-width="140">
            <template #default="{ row, $index }">
              <div class="row-wrap">
                <span
                  class="cat-dot"
                  :style="{ background: chartColors[$index % chartColors.length] }"
                />
                <strong>{{ row.name }}</strong>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="占比进度" min-width="200">
            <template #default="{ row, $index }">
              <el-progress
                :percentage="Math.min(100, Math.max(2, row.percent))"
                :color="chartColors[$index % chartColors.length]"
                :show-text="false"
                :stroke-width="7"
              />
            </template>
          </el-table-column>
          <el-table-column label="占比" align="right" width="90">
            <template #default="{ row }">
              <span class="mono muted-pct">{{ row.percent }}%</span>
            </template>
          </el-table-column>
          <el-table-column label="支出金额" align="right" width="140">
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
