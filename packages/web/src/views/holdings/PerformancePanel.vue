<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { ArrowLeftRight, ChartNoAxesCombined, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next';
import {
  addMonths,
  aggregateHoldingReturns,
  buildCalendar,
  type HoldingReturnPoint,
  type PortfolioReturnPoint,
} from '@family-finance/shared';
import { fetchHoldingPerformance, type EnrichedHolding } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { calendarWeekdays, daySubtitle, demoAwareLabel, institutionLabel, monthLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import GainTrend from './GainTrend.vue';
import PortfolioReturns from './PortfolioReturns.vue';
import { portfolioPeriod } from './portfolioPeriods';
import { gainBasisLabel } from './gainBasis';

const props = defineProps<{ holdings: EnrichedHolding[]; today: string; hidden: boolean; memberId?: string }>();
const { t, locale } = useI18n();
const { formatSignedProfit, formatRate, currencyCode } = useMoney();
const expanded = ref(true);
const loading = ref(true);
const failed = ref(false);
const selectedId = ref('all');
const selectedDate = ref(props.today);
const annual = ref(false);
const histories = shallowRef(new Map<string, HoldingReturnPoint[]>());

let request = 0;
async function load() {
  const token = ++request;
  loading.value = true;
  failed.value = false;
  try {
    const response = await fetchHoldingPerformance(props.memberId);
    if (token !== request) return;
    histories.value = new Map(response.items.map((item) => [item.holdingId, item.points]));
  } catch {
    if (token === request) failed.value = true;
  } finally {
    if (token === request) loading.value = false;
  }
}
watch(() => props.today, (next, previous) => {
  if (selectedDate.value === previous) selectedDate.value = next;
});
watch(() => props.holdings, (items, previous) => {
  // A price check can update its timestamp without changing any holding events.
  if (!failed.value && previous?.length === items.length &&
    items.every((item, i) => item.id === previous[i]?.id && item.version === previous[i]?.version)) return;
  if (selectedId.value !== 'all' && !items.some(({ id }) => id === selectedId.value)) {
    selectedId.value = 'all';
    selectDate(props.today);
  }
  void load();
}, { immediate: true });

function name(holding: EnrichedHolding) {
  return demoAwareLabel(holding.name) + ' · ' + institutionLabel(holding.institutionName);
}

const holdings = computed(() => props.holdings.filter((holding) =>
  selectedId.value === 'all' || selectedId.value === holding.id,
));
const series = computed(() => {
  const historiesForSelection = holdings.value.map((holding) => histories.value.get(holding.id) ?? []);
  const points = aggregateHoldingReturns(historiesForSelection, props.today);
  // The aggregator includes a synthetic "today" for coverage, even without any event.
  const hasTodayEvent = historiesForSelection.some((items) => items.at(-1)?.date === props.today);
  return {
    histories: historiesForSelection,
    byDate: new Map(points.map((point) => [point.date, point])),
    trend: hasTodayEvent ? points : points.filter((point) => point.date !== props.today),
  };
});
const current = computed(() => series.value.byDate.get(props.today));
// A market close often arrives the next day in the household's time zone.
// Keep today's coverage unchanged and link to the actual date of that close.
const recent = computed(() => {
  if (current.value?.dailyCount || current.value?.intervalCount) return undefined;
  const point = series.value.trend.findLast((entry) => entry.dailyCount > 0);
  if (point && holdings.value.some((item) =>
    item.market?.quoteDate === point.date && item.summary.lastValuationOn === point.date,
  )) return point;
  return undefined;
});
const selected = computed(() => series.value.byDate.get(selectedDate.value));
const month = computed(() => selectedDate.value.slice(0, 7));
const year = computed(() => month.value.slice(0, 4));
const minMonth = computed(() => series.value.trend[0]?.date.slice(0, 7) ?? props.today.slice(0, 7));
const period = computed(() => annual.value ? year.value : month.value);
const periodTotals = computed(() => portfolioPeriod(series.value.histories, period.value, props.today));
const yearMonths = computed(() => {
  const label = new Intl.DateTimeFormat(locale.value, { month: 'short', timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => {
    const key = addMonths(year.value + '-01', i);
    return {
      key, label: label.format(new Date(key + '-01T00:00:00Z')),
      totals: portfolioPeriod(series.value.histories, key, props.today),
      disabled: key < minMonth.value || key > props.today.slice(0, 7),
    };
  });
});

function selectDate(date: string, byYear = false) {
  selectedDate.value = date;
  annual.value = byYear;
  expanded.value = true;
}

function selectMonth(next: string, byYear = false) {
  if (next > props.today.slice(0, 7) || next < minMonth.value) return;
  selectDate(next === props.today.slice(0, 7)
    ? props.today
    : series.value.trend.findLast(({ date }) => date.startsWith(next))?.date ?? next + '-01', byYear);
}

function step(delta: number) {
  if (!annual.value) return selectMonth(addMonths(month.value, delta));
  const next = addMonths(month.value, delta * 12);
  const currentMonth = props.today.slice(0, 7);
  selectMonth(next < minMonth.value ? minMonth.value : next > currentMonth ? currentMonth : next, true);
}

const dayDetails = computed(() => holdings.value
  .filter((item) => item.firstBoughtOn <= selectedDate.value &&
    (!item.summary.settledOn || item.summary.settledOn >= selectedDate.value))
  .map((holding) => ({
    holding,
    point: histories.value.get(holding.id)?.find((entry) => entry.date === selectedDate.value),
  }))
  .sort((a, b) => Number(b.point?.gainCents != null) - Number(a.point?.gainCents != null)));
const showAll = ref(false);
const previewCount = 5;
const visibleDetails = computed(() => showAll.value ? dayDetails.value : dayDetails.value.slice(0, previewCount));
watch([selectedDate, selectedId], () => { showAll.value = false; });

const shortAmount = computed(() => new Intl.NumberFormat(locale.value, {
  notation: 'compact', signDisplay: 'exceptZero', maximumSignificantDigits: 3,
}));

function inCell(cents: number) {
  const amount = cents / 100;
  const text = (amount > 0 ? '+' : '') + amount;
  return text.length <= 7 ? text : shortAmount.value.format(amount);
}

function gainClass(value: number | null | undefined) {
  if (value == null || value === 0) return '';
  return value > 0 ? 'positive' : 'negative';
}

function pct(value: number | null) {
  return value === null ? '—' : formatRate(value);
}

function partial(point?: PortfolioReturnPoint) {
  return !!point && point.dailyCount > 0 && point.dailyCount < point.expectedCount;
}

function coverage(point: PortfolioReturnPoint) {
  return t('performance.coverage', { count: point.dailyCount, total: point.expectedCount });
}

function summary(point?: PortfolioReturnPoint) {
  if (point?.dailyGainCents != null) return formatSignedProfit(point.dailyGainCents);
  if (point?.expectedCount === 0) return '—';
  return t('performance.pending');
}

function dayDescription(date: string) {
  const point = series.value.byDate.get(date);
  const label = [date, summary(point)];
  if (point && point.expectedCount > 0) label.push(coverage(point));
  if (point?.intervalCount) label.push(t('performance.interval'));
  return label.join(' · ');
}

const calendar = computed(() => buildCalendar(month.value).map((date) => {
  if (!date) return null;
  const point = series.value.byDate.get(date);
  const amount = point?.dailyGainCents;
  return { date, point, amount, label: amount == null ? '' : inCell(amount), future: date > props.today };
}));
</script>

<template>
  <el-card v-if="holdings.length" shadow="never">
    <div class="stack-md">
      <div class="row-between panel-head">
        <button
          class="section-title toggle"
          type="button"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          <ChartNoAxesCombined :size="18" />
          {{ t('performance.title') }}
          <ChevronDown :size="16" :class="{ closed: !expanded }" />
        </button>
        <el-select
          v-model="selectedId"
          :aria-label="t('performance.scope')"
          class="scope"
          filterable
          @change="selectDate(today)"
        >
          <el-option :label="t('performance.all')" value="all" />
          <el-option
            v-for="holding in props.holdings"
            :key="holding.id"
            :label="name(holding)"
            :value="holding.id"
          />
        </el-select>
      </div>

      <span v-if="hidden" class="field-hint">{{ t('performance.hidden') }}</span>
      <span v-else-if="loading" class="field-hint" role="status">{{ t('common.loading') }}</span>
      <div v-else-if="failed" class="row-wrap" role="alert">
        {{ t('common.loadFailed') }}
        <el-button link type="primary" @click="load">{{ t('common.refreshLatest') }}</el-button>
      </div>

      <template v-else>
        <PortfolioReturns
          :today="today" :histories="series.histories" :by-date="series.byDate" @select="selectDate"
        />
        <button v-if="recent" type="button" class="recent" @click="selectDate(recent.date)">
          <span>{{ t('quotes.recent', { date: recent.date }) }}</span>
          <span :class="gainClass(recent.dailyGainCents)" class="mono">
            {{ summary(recent) }}
            <template v-if="recent.dailyReturnPct != null"> · {{ pct(recent.dailyReturnPct) }}</template>
          </span>
          <span v-if="partial(recent)">{{ t('performance.partial') }}</span>
          <ChevronRight :size="14" aria-hidden="true" />
        </button>

        <div v-if="expanded" class="panel-grid">
          <GainTrend
            class="trend"
            :points="series.trend"
            :today="today"
            :selected="selectedDate"
            @select="selectDate"
          />

          <section class="calendar stack-sm">
            <div class="row-between calendar-head">
              <div class="segmented" role="group" :aria-label="t('performance.range')">
                <button
                  type="button" class="segmented-item" :class="{ active: !annual }"
                  :aria-pressed="!annual" @click="annual = false"
                >{{ t('returns.calendar') }}</button>
                <button
                  type="button" class="segmented-item" :class="{ active: annual }"
                  :aria-pressed="annual" @click="annual = true"
                >{{ t('returns.byMonth') }}</button>
              </div>
              <div class="stepper">
                <el-button
                  size="small"
                  text
                  :aria-label="t(annual ? 'returns.previousYear' : 'month.prevMonth')"
                  :disabled="period <= minMonth.slice(0, period.length)"
                  @click="step(-1)"
                >
                  <ChevronLeft :size="16" />
                </el-button>
                <button type="button" :title="t('common.today')" class="month" @click="selectDate(today, annual)">
                  {{ annual ? year : monthLabel(month, today) }}
                </button>
                <el-button
                  size="small"
                  text
                  :aria-label="t(annual ? 'returns.nextYear' : 'month.nextMonth')"
                  :disabled="period >= today.slice(0, period.length)"
                  @click="step(1)"
                >
                  <ChevronRight :size="16" />
                </el-button>
              </div>
            </div>
            <div class="row-wrap period-totals" aria-live="polite">
              <span class="metric-label">{{ t(annual ? 'returns.annual' : 'returns.monthly') }} · {{ currencyCode }}</span>
              <strong class="mono" :class="gainClass(periodTotals.gainCents)">
                {{ periodTotals.gainCents === null ? '—' : formatSignedProfit(periodTotals.gainCents) }}
              </strong>
              <span v-if="periodTotals.returnPct !== null" class="mono" :class="gainClass(periodTotals.gainCents)">
                {{ pct(periodTotals.returnPct) }}
              </span>
              <span v-if="periodTotals.partial" class="interval">{{ t('returns.partial') }}</span>
            </div>
            <div v-if="annual" class="months">
              <button
                v-for="cell in yearMonths" :key="cell.key" type="button" class="month-cell"
                :disabled="cell.disabled" :class="gainClass(cell.totals.gainCents)"
                @click="selectMonth(cell.key)"
              >
                <span class="metric-label">{{ cell.label }}</span>
                <strong class="mono">
                  {{ cell.totals.gainCents === null ? '—' : formatSignedProfit(cell.totals.gainCents) }}
                </strong>
                <span v-if="cell.totals.partial" class="interval">{{ t('returns.partial') }}</span>
                <span v-else-if="cell.totals.returnPct !== null" class="mono">{{ pct(cell.totals.returnPct) }}</span>
              </button>
            </div>
            <div v-else class="days">
              <span v-for="weekday in calendarWeekdays()" :key="weekday" class="weekday">{{ weekday }}</span>
              <template v-for="(cell, index) in calendar" :key="cell?.date ?? index">
                <span v-if="!cell"></span>
                <button
                  v-else
                  type="button"
                  class="day"
                  :class="[gainClass(cell.amount), { selected: cell.date === selectedDate }]"
                  :disabled="cell.future"
                  :title="cell.future ? cell.date : dayDescription(cell.date)"
                  :aria-label="cell.future ? cell.date : dayDescription(cell.date)"
                  :aria-pressed="cell.date === selectedDate"
                  :aria-current="cell.date === today ? 'date' : undefined"
                  @click="selectedDate = cell.date"
                >
                  <span class="number">{{ Number(cell.date.slice(-2)) }}</span>
                  <span v-if="cell.label" class="mono value" :style="{ '--digits': cell.label.length }">{{ cell.label }}</span>
                  <ArrowLeftRight v-else-if="cell.point?.intervalCount" :size="13" class="interval" />
                  <span v-else-if="!cell.future" class="empty">—</span>
                  <span v-if="partial(cell.point)" class="dot"></span>
                </button>
              </template>
            </div>
            <div v-if="!annual" class="legend field-hint">
              <span class="dot"></span>{{ t('performance.partial') }}
              <ArrowLeftRight :size="14" class="interval" />{{ t('performance.interval') }}
            </div>
            <span class="field-hint">{{ t(annual ? 'returns.yearHint' : 'returns.dailyHint') }}</span>
          </section>

          <section v-if="!annual" class="detail stack-sm">
            <div class="row-between detail-head">
              <strong>{{ daySubtitle(selectedDate, today) }}</strong>
              <span v-if="selected?.dailyGainCents != null" :class="gainClass(selected.dailyGainCents)">
                {{ partial(selected) ? t('performance.partial') : t('performance.daily') }}
                <strong class="mono">{{ formatSignedProfit(selected.dailyGainCents) }}</strong>
                <span v-if="selected.dailyReturnPct != null" class="mono"> · {{ pct(selected.dailyReturnPct) }}</span>
              </span>
              <span v-else-if="dayDetails.length" class="field-hint">{{ t('performance.daily') }} · {{ t('returns.pending') }}</span>
            </div>
            <div v-if="dayDetails.length > 1 || selected?.intervalCount" class="row-wrap field-hint">
              <span>{{ t('performance.coverage', { count: selected?.dailyCount ?? 0, total: dayDetails.length }) }}</span>
              <span v-if="selected?.intervalCount" class="interval">
                {{ t('performance.interval') }} · {{ selected.intervalCount }}
              </span>
            </div>
            <span v-if="selected?.intervalCount" class="field-hint">{{ t('performance.intervalHint') }}</span>
            <span v-if="!dayDetails.length" class="field-hint">{{ t('performance.inactive') }}</span>
            <div v-else>
              <div v-for="{ holding, point } in visibleDetails" :key="holding.id" class="row-between record">
                <RouterLink :to="{ path: '/holdings/' + holding.id, query: { memberId: memberId || undefined } }">{{ name(holding) }}</RouterLink>
                <div v-if="point && point.gainCents !== null" class="numbers">
                  <span v-if="point.kind === 'interval'" class="interval">
                    {{ t('performance.interval') }} · {{ point.fromDate }} → {{ point.date }}
                  </span>
                  <span v-else-if="point.basis" class="field-hint">{{ gainBasisLabel(point) }}</span>
                  <span class="mono" :class="gainClass(point.gainCents)">
                    {{ formatSignedProfit(point.gainCents) }} · {{ pct(point.returnPct) }}
                  </span>
                </div>
                <span v-else class="field-hint">
                  {{ t(point?.kind === 'initial' ? 'performance.initial' : 'performance.pending') }}
                </span>
              </div>
              <button
                v-if="dayDetails.length > previewCount" class="btn btn-ghost btn-sm"
                type="button" :aria-expanded="showAll" @click="showAll = !showAll"
              >
                {{ showAll ? t('accounts.collapseHoldings') : t('accounts.showHoldings', { count: dayDetails.length }) }}
              </button>
            </div>
          </section>
        </div>
        <details v-if="expanded" class="field-hint calculations">
          <summary>{{ t('performance.how') }}</summary>
          <p>{{ t('performance.cumulativeRule') }}</p>
          <p>{{ t('performance.dailyRule') }}</p>
          <p>{{ t('performance.coverageRule') }}</p>
          <p>{{ t('returns.periodRule') }}</p>
          <p>{{ t('returns.rateRule') }}</p>
        </details>
      </template>
    </div>
  </el-card>
</template>

<style scoped>
.panel-head, .calendar-head, .detail-head, .record {
  flex-wrap: wrap;
  gap: 0.45rem;
}

.calculations summary { cursor: pointer; }
.calculations p { margin: 0.45rem 0 0; line-height: 1.6; }

.toggle, .month {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  border: 0;
  background: transparent;
  padding: 0;
}

.toggle svg { color: var(--color-accent); }
.closed { transform: rotate(-90deg); }
.scope { width: min(100%, 245px); }
.recent {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem 0.45rem;
  flex-wrap: wrap;
  border: 0;
  color: var(--color-accent);
  background: transparent;
  padding: 0;
  font-size: 13px;
}
.recent:hover { text-decoration: underline; }
.positive { color: var(--color-holding-gain-up); }
.negative { color: var(--color-holding-gain-down); }
.interval { color: var(--color-amber); }

.panel-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: "calendar" "detail" "trend";
}

.trend { grid-area: trend; }
.calendar { grid-area: calendar; }
.detail { grid-area: detail; }

@media (min-width: 840px) {
  .panel-grid {
    grid-template-areas: "trend calendar" "detail calendar";
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    column-gap: 1.6rem;
    align-items: start;
  }
}

.stepper {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
}

.month {
  font-weight: 600;
  font-size: 13px;
}

.calendar { container-type: inline-size; }
.calendar-head .segmented-item { padding: 0.32rem 0.6rem; }
.period-totals { font-size: 13px; overflow-wrap: anywhere; }
.period-totals strong { font-size: 16px; }
.months {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.4rem;
}
.month-cell {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.45rem 0.2rem;
  min-height: 70px;
  border-radius: var(--radius-control);
  border: 1px solid transparent;
  background: var(--color-canvas);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.month-cell:disabled { opacity: 0.4; cursor: default; }
.month-cell:is(:hover, :focus-visible):enabled { border-color: var(--color-accent); }
.month-cell.positive { background: var(--color-holding-gain-up-bg); }
.month-cell.negative { background: var(--color-holding-gain-down-bg); }
@container (max-width: 410px) {
  .calendar-head { flex-direction: column; }
  .months { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .calendar-head .segmented-item { min-height: 32px; }
  .stepper :deep(button) { min-height: 32px; }
}

.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
}

.weekday {
  text-align: center;
  font-size: 11px;
  color: var(--color-muted);
}

.day {
  container-type: inline-size;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex-direction: column;
  position: relative;
  min-height: 45px;
  border-radius: 7px;
  background: var(--color-canvas);
  border: 1px solid transparent;
  padding: 2px 0;
  text-align: center;
  overflow: hidden;
}

.day.positive { background: var(--color-holding-gain-up-bg); }
.day.negative { background: var(--color-holding-gain-down-bg); }
.day:hover:not(:disabled), .day.selected { border-color: var(--color-accent); }
.day.selected { box-shadow: inset 0 0 0 1px var(--color-accent); }
.day:disabled {
  cursor: default;
  opacity: 0.38;
}

.number {
  font-size: 12px;
  color: var(--color-ink);
}

.day[aria-current="date"] .number {
  color: var(--color-accent);
  font-weight: 700;
}

.day .value {
  font-size: 11px;
  font-size: clamp(8px, 158cqw / var(--digits), 11px);
}
.day .empty { color: var(--color-placeholder); }
.day .interval { margin-top: 3px; }
.dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-amber);
}

.day .dot {
  position: absolute;
  right: 4px;
  top: 4px;
}

.legend {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.record {
  padding-block: 0.5rem;
  border-top: 1px solid var(--color-divider);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.record a { color: var(--color-accent); }
.numbers {
  display: grid;
  justify-items: end;
  margin-left: auto;
}

@container (max-width: 385px) {
  .days { gap: 2px; }
}
@media (max-width: 440px) {
  .scope { width: 100%; }
}
</style>
