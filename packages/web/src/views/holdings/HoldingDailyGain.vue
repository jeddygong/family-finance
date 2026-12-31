<script setup lang="ts">
import { computed } from 'vue';
import { addDays, type HoldingComputedSummary, type HoldingReturnPoint } from '@family-finance/shared';
import AmountText from '../../components/common/AmountText.vue';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { gainBasisLabel } from './gainBasis';
import HoldingGain from './HoldingGain.vue';

const props = defineProps<{
  summary: Pick<HoldingComputedSummary, 'dailyGainCents' | 'dailyReturnPct' | 'latestGain' | 'status'>;
  today: string;
  fallback?: HoldingReturnPoint;
  firstDay?: boolean;
  metric?: boolean;
  inline?: boolean;
  masked?: boolean;
}>();
const { t } = useI18n();
const { formatRate } = useMoney();
const latest = computed(() => props.summary.latestGain ?? props.fallback);
// Never move an earlier result or an unconfirmed interval into today's total.
const reference = computed(() => {
  const point = latest.value;
  if (props.masked || props.summary.dailyGainCents != null || point?.gainCents == null) return;
  if (!props.metric && props.summary.status === 'settled') return;
  if (point.kind === 'interval' || (point.kind === 'daily' && point.date < props.today)) return point;
});
const basis = computed(() => gainBasisLabel(reference.value ??
  (latest.value?.date === props.today && props.summary.dailyGainCents != null ? latest.value : null)));
</script>

<template>
  <span class="daily-result" :class="{ metric, inline }">
    <template v-if="summary.dailyGainCents != null">
      <template v-if="metric">
        <AmountText :cents="summary.dailyGainCents" :masked="masked" :mode="masked ? 'plain' : 'holding-gain'" class="metric-value" />
        <span v-if="!masked && summary.dailyReturnPct != null" class="field-hint">
          {{ t('performance.rate') }} <span class="mono">{{ formatRate(summary.dailyReturnPct) }}</span>
        </span>
      </template>
      <HoldingGain v-else :masked="!!masked" :inline="inline" :cents="summary.dailyGainCents" :rate="summary.dailyReturnPct" />
    </template>
    <span v-else-if="summary.status === 'settled'" class="field-hint">{{ metric ? t('holdings.statusSettled') : '—' }}</span>
    <template v-else>
      <span class="pending">
        <strong>{{ t('returns.pending') }}</strong>
        <span v-if="metric && firstDay" class="field-hint">{{ t('performance.initial') }}</span>
        <span v-else-if="metric && reference?.kind === 'interval' && reference.date === today" class="field-hint">
          {{ t('performance.missingClose', { date: addDays(today, -1) }) }}
        </span>
      </span>
    </template>
    <span v-if="reference?.gainCents != null" class="reference">
      <span class="reference-gain">
        <span>{{ t(reference.kind === 'interval' ? 'performance.interval' : 'performance.recent') }}</span>
        <AmountText :cents="reference.gainCents" mode="holding-gain" />
        <span v-if="reference.returnPct != null" class="mono">{{ formatRate(reference.returnPct) }}</span>
      </span>
      <span class="dates">
        <template v-if="reference.kind === 'interval'"><time>{{ reference.fromDate }}</time> – </template>
        <time>{{ reference.date }}</time>
      </span>
    </span>
    <span v-if="basis" class="baseline">{{ basis }}</span>
  </span>
</template>

<style scoped>
.daily-result {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 0;
  gap: 0.15rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
  text-align: end;
  color: var(--color-muted);
  font-size: 11px;
}
.pending { display: flex; flex-wrap: wrap; gap: 0 0.5rem; align-items: baseline; }
.pending .field-hint, .baseline { text-wrap: balance; }
.pending strong { font-size: 12px; font-weight: 500; }
.reference { display: grid; max-width: 100%; gap: 0.1rem; }
.reference-gain { display: flex; justify-content: flex-end; align-items: baseline; flex-wrap: wrap; gap: 0 0.35rem; }
.dates time { white-space: nowrap; }
.inline { margin-left: auto; font-size: 12px; }
.metric { flex: 1; align-items: flex-start; justify-content: space-between; text-align: start; font-size: 12px; }
.metric .reference-gain { justify-content: flex-start; }
.metric .pending strong { font-size: 18px; font-weight: 600; line-height: 1.6; }
.metric .reference-gain :deep(.amount-text) { font-size: 14px; font-weight: 600; }
@media (max-width: 600px) {
  .metric .metric-value, .metric .pending strong { font-size: clamp(14px, 4vw, 20px); line-height: 1.3; }
}
</style>
