<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight } from 'lucide-vue-next';
import { holdingPeriodGains, type GainPeriod, type HoldingReturnPoint } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import GainTrend from './GainTrend.vue';
import { gainBasisLabel } from './gainBasis';

const props = defineProps<{ points: HoldingReturnPoint[] }>();
const { t } = useI18n();
const { formatSignedProfit } = useMoney();
const period = ref<GainPeriod | 'total'>('total');
const periods = computed(() => (['day', 'week', 'month', 'year', 'total'] as const)
  .map(value => ({ value, label: t(`trend.${value}`) })));
const latest = computed(() => props.points.at(-1)?.date ?? '');
const selected = ref('');
const hovered = ref('');
const page = ref(0);
const pageSize = 12;
const bars = computed(() => period.value === 'total' ? [] : holdingPeriodGains(props.points, period.value));
watch([period, latest], () => { page.value = 0; selected.value = ''; });
watch(page, () => { selected.value = ''; hovered.value = ''; });
watch(bars, (items) => {
  page.value = Math.min(page.value, Math.max(0, Math.ceil(items.length / pageSize) - 1));
  hovered.value = '';
});

const plot = computed(() => {
  const end = bars.value.length - page.value * pageSize;
  const visible = bars.value.slice(Math.max(0, end - pageSize), end);
  const amounts = visible.map(bar => bar.gainCents);
  const max = Math.max(0, ...amounts);
  const min = Math.min(0, ...amounts);
  const y = (amount: number) => max === min ? 50 : 8 + 84 * (max - amount) / (max - min);
  const zero = y(0);
  const columns = visible.map(bar => {
    const date = bar.periodStart;
    const value = y(bar.gainCents);
    const range = bar.from === bar.to ? bar.to : bar.from + ' – ' + bar.to;
    const label = period.value === 'year' ? date.slice(0, 4)
      : period.value === 'month' ? date.slice(2, 7) : date.slice(5);
    return {
      date, label, range, cents: bar.gainCents,
      top: Math.min(zero, value) + '%', height: Math.abs(value - zero) + '%',
    };
  });
  return { zero: zero + '%', columns };
});
const active = computed(() => plot.value.columns.find(col => col.date === (hovered.value || selected.value))
  ?? plot.value.columns.at(-1));
const basis = computed(() => period.value === 'day'
  ? gainBasisLabel(props.points.find(point => point.date === active.value?.date)) : '');
</script>

<template>
  <section class="stack-sm holding-trend">
    <div class="row-between trend-head">
      <h2 class="section-title">{{ t('trend.title') }}</h2>
      <el-segmented v-model="period" :options="periods" :aria-label="t('performance.range')" />
    </div>
    <GainTrend
      v-if="period === 'total'" full-history :points="points" :today="latest"
      :selected="selected" @select="selected = $event"
    />
    <template v-else>
      <template v-if="active">
        <div class="row-between trend-head">
          <div class="row-wrap">
            <strong class="mono amount" :class="{ positive: active.cents > 0, negative: active.cents < 0 }">
              {{ formatSignedProfit(active.cents) }}
            </strong>
            <span class="mono field-hint">{{ active.range }}</span>
            <span v-if="basis" class="field-hint">{{ basis }}</span>
          </div>
          <div v-if="bars.length > pageSize" class="row-wrap">
            <el-button
              :icon="ChevronLeft" size="small" circle :aria-label="t('trend.older')"
              :disabled="(page + 1) * pageSize >= bars.length" @click="page++"
            />
            <el-button
              :icon="ChevronRight" size="small" circle :aria-label="t('trend.newer')"
              :disabled="!page" @click="page--"
            />
          </div>
        </div>
        <div class="bars" :class="{ dense: plot.columns.length > 6 }" @mouseleave="hovered = ''">
          <div class="axis" :style="{ top: plot.zero }" />
          <button
            v-for="col in plot.columns" :key="col.date" class="column" type="button"
            :aria-label="col.range + ' · ' + formatSignedProfit(col.cents)" :aria-pressed="col.date === active.date"
            @mouseenter="hovered = col.date" @click="selected = col.date"
            @focus="hovered = col.date" @blur="hovered = ''"
          >
            <span
              class="bar" :class="{ positive: col.cents > 0, negative: col.cents < 0 }"
              :style="{ top: col.top, height: col.height }"
            />
            <span class="tick mono">{{ col.label }}</span>
          </button>
        </div>
      </template>
      <div v-else class="empty field-hint">{{ t('performance.noValues') }}</div>
      <span class="field-hint">{{ t(period === 'day' ? 'trend.dailyHint' : 'trend.periodHint') }}</span>
    </template>
  </section>
</template>

<style scoped>
.trend-head { flex-wrap: wrap; }
@media (max-width: 480px) {
  .trend-head :deep(.el-segmented__item) { padding-inline: 7px; }
  .trend-head :deep(.el-segmented) { font-size: 13px; }
}
.amount { font-size: 20px; overflow-wrap: anywhere; }
.positive { color: var(--color-holding-gain-up); }
.negative { color: var(--color-holding-gain-down); }
.empty { display: grid; height: 136px; place-content: center; background: var(--color-canvas); border-radius: var(--radius-control); }
.bars {
  display: flex;
  position: relative;
  height: 156px;
  margin-bottom: 1.5rem;
  border-block: 1px solid var(--color-divider);
  container-type: inline-size;
}
.axis { position: absolute; width: 100%; border-top: 1px solid var(--color-border-strong); }
.column {
  position: relative;
  flex: 1;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-muted);
  cursor: pointer;
}
.bar {
  position: absolute;
  width: min(58%, 46px);
  min-height: 2px;
  left: 50%;
  transform: translateX(-50%);
  border-radius: 3px;
  background: currentColor;
  opacity: 0.65;
}
.tick {
  position: absolute;
  top: calc(100% + 6px);
  left: 50%;
  transform: translateX(-50%);
  white-space: nowrap;
  font-size: 11px;
}
.column[aria-pressed="true"] { color: var(--color-accent); background: color-mix(in srgb, currentColor 6%, transparent); }
.column[aria-pressed="true"] .bar { opacity: 1; }
@container (max-width: 510px) {
  .dense .column:nth-child(odd) .tick { visibility: hidden; }
  .dense .column:first-of-type .tick { left: 0; transform: none; }
  .dense .column:last-of-type .tick { left: auto; right: 0; transform: none; }
}
</style>
