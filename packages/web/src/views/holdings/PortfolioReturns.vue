<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { addDays, type HoldingReturnPoint, type PortfolioReturnPoint } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { dailySummary, portfolioPeriod } from './portfolioPeriods';

const props = defineProps<{
  today: string;
  histories: HoldingReturnPoint[][];
  byDate: Map<string, PortfolioReturnPoint>;
}>();
const emit = defineEmits<{ select: [date: string, annual: boolean] }>();
const { t } = useI18n();
const { formatSignedProfit, formatRate } = useMoney();

const summaries = computed(() => {
  const today = props.today;
  const yesterday = addDays(today, -1);
  const current = props.byDate.get(today);
  const previous = props.byDate.get(yesterday);
  return [
    { label: t('performance.today'), date: today, point: current,
      data: dailySummary(props.histories, today, current) },
    { label: t('returns.yesterday'), date: yesterday, point: previous,
      data: dailySummary(props.histories, yesterday, previous) },
    { label: t('returns.month'), date: today,
      data: portfolioPeriod(props.histories, today.slice(0, 7), today) },
    { label: t('returns.year'), date: today, annual: true,
      data: portfolioPeriod(props.histories, today.slice(0, 4), today) },
  ].map(item => {
    const pending = 'point' in item && item.data.expectedCount > 0 && item.data.gainCents == null;
    return {
      ...item, pending,
      amount: item.data.gainCents == null ? pending ? t('returns.pending') : '—' : formatSignedProfit(item.data.gainCents),
    };
  });
});
</script>

<template>
  <div class="summaries">
    <button
      v-for="{ label, date, annual, point, data, amount, pending } in summaries"
      :key="label" type="button" class="summary"
      :class="{ positive: (data.gainCents ?? 0) > 0, negative: (data.gainCents ?? 0) < 0 }"
      @click="emit('select', date, !!annual)"
    >
      <span class="metric-label">{{ label }} <ChevronRight :size="13" aria-hidden="true" /></span>
      <strong :class="pending ? 'pending' : 'mono'" :style="{ '--digits': amount.length }">{{ amount }}</strong>
      <span class="meta">
        <span v-if="data.returnPct != null" class="mono">{{ formatRate(data.returnPct) }}</span>
        <span v-if="data.partial" class="warning">{{ t(point ? 'performance.partial' : 'returns.partial') }}</span>
        <span v-else-if="point?.intervalCount" class="warning">{{ t('performance.interval') }}</span>
        <span v-else-if="!pending && data.gainCents == null" class="field-hint">
          {{ t(data.expectedCount ? 'returns.pending' : 'performance.inactive') }}
        </span>
        <span v-if="point && point.expectedCount > 1" class="field-hint" :title="t('performance.coverage', {
          count: point.dailyCount, total: point.expectedCount,
        })">{{ point.dailyCount }}/{{ point.expectedCount }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.summaries {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.65rem;
}
.summary {
  container-type: inline-size;
  display: grid;
  align-content: start;
  gap: 0.25rem;
  padding: 0.8rem 1rem;
  text-align: start;
  color: var(--color-ink);
  border: 1px solid transparent;
  background: var(--color-canvas);
  border-radius: var(--radius-md);
  overflow-wrap: anywhere;
}
.summary:is(:hover, :focus-visible) { border-color: var(--color-accent); }
.metric-label { display: flex; align-items: center; justify-content: space-between; }
strong {
  font-size: 16px;
  font-size: clamp(12px, 160cqw / var(--digits), clamp(16px, 1.5vw, 20px));
}
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0 0.45rem; font-size: 12px; }
.pending { color: var(--color-muted); font-size: 14px; font-weight: 600; }
.positive { color: var(--color-holding-gain-up); }
.negative { color: var(--color-holding-gain-down); }
.warning { color: var(--color-amber); }
@media (max-width: 760px) {
  .summaries { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; }
  .summary { padding: 0.6rem; }
}
</style>
