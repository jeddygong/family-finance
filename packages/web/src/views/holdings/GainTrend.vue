<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { addDays, daysBetween, shiftYears, type PortfolioReturnPoint } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';

const props = defineProps<{
  points: Pick<PortfolioReturnPoint, 'date' | 'cumulativeGainCents'>[];
  fullHistory?: boolean;
  today: string;
  selected: string;
}>();
const emit = defineEmits<{ select: [date: string] }>();
const { t } = useI18n();
const { formatSignedProfit } = useMoney();
const period = ref(30);
const periods = computed(() => [
  { label: t('performance.week'), value: 7 },
  { label: t('performance.month'), value: 30 },
  { label: t('performance.year'), value: 365 },
  { label: t('common.all'), value: 0 },
]);
const start = computed(() => {
  if (props.fullHistory || period.value === 0) return props.points[0]?.date ?? props.today;
  if (period.value === 365) return addDays(shiftYears(props.today, -1), 1);
  return addDays(props.today, 1 - period.value);
});

const chart = computed(() => {
  const visible = props.points.filter((point) => point.date >= start.value);
  const span = daysBetween(start.value, props.today) || 1;
  let low = visible[0]?.cumulativeGainCents ?? 0;
  let high = low;
  for (const point of visible) {
    low = Math.min(low, point.cumulativeGainCents);
    high = Math.max(high, point.cumulativeGainCents);
  }
  // Date-based spacing avoids making an unvalued month look like a single trading day.
  const min = Math.min(0, low);
  const max = Math.max(0, high);
  const y = (amount: number) => max === min ? 50 : 90 - 80 * (amount - min) / (max - min);
  const nodes = visible.map((point, index) => ({
    ...point,
    x: start.value === props.today ? 50 : 2 + 96 * daysBetween(start.value, point.date) / span,
    y: y(point.cumulativeGainCents),
    gap: index > 0 && daysBetween(visible[index - 1]!.date, point.date) > 1,
  }));
  return { nodes, zero: y(0), low, high };
});
const hovered = ref<number | null>(null);
watch([period, () => props.points, () => props.selected], () => { hovered.value = null; });
const activeIndex = computed(() => {
  if (hovered.value !== null) return hovered.value;
  const index = chart.value.nodes.findIndex((point) => point.date === props.selected);
  return index < 0 ? chart.value.nodes.length - 1 : index;
});
const active = computed(() => chart.value.nodes[activeIndex.value]);

function inspect(event: MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const x = (event.clientX - box.left) / box.width * 100;
  const nodes = chart.value.nodes;
  let nearest = 0;
  for (let i = 1; i < nodes.length; i++) {
    if (Math.abs(nodes[i]!.x - x) < Math.abs(nodes[nearest]!.x - x)) nearest = i;
  }
  hovered.value = nearest;
}

function select(index: number) {
  const node = chart.value.nodes[index];
  if (node) emit('select', node.date);
}

function pick(event: MouseEvent) {
  inspect(event);
  select(activeIndex.value);
}
</script>

<template>
  <section class="stack-sm">
    <div v-if="!fullHistory" class="row-between head">
      <h3 class="section-title">{{ t('performance.chart') }}</h3>
      <el-segmented v-model="period" size="small" :options="periods" :aria-label="t('performance.range')" />
    </div>
    <template v-if="active">
      <div class="row-wrap">
        <strong class="mono total" :class="{ positive: active.cumulativeGainCents > 0, negative: active.cumulativeGainCents < 0 }">
          {{ formatSignedProfit(active.cumulativeGainCents) }}
        </strong>
        <span class="mono field-hint">{{ active.date }}</span>
      </div>
      <div
        class="plot"
        role="slider"
        tabindex="0"
        :aria-label="t('performance.chart')"
        :aria-valuemin="1"
        :aria-valuemax="chart.nodes.length"
        :aria-valuenow="activeIndex + 1"
        :aria-valuetext="active.date + ' · ' + formatSignedProfit(active.cumulativeGainCents)"
        @mousemove="inspect"
        @mouseleave="hovered = null"
        @click="pick"
        @keydown.left.prevent="select(activeIndex - 1)"
        @keydown.right.prevent="select(activeIndex + 1)"
        @keydown.home.prevent="select(0)"
        @keydown.end.prevent="select(chart.nodes.length - 1)"
      >
        <svg width="100%" height="100%" aria-hidden="true">
          <line v-for="axis in [10, 50, 90]" :key="axis" x1="0" x2="100%" :y1="axis + '%'" :y2="axis + '%'" class="guide" />
          <line x1="0" x2="100%" :y1="chart.zero + '%'" :y2="chart.zero + '%'" class="baseline" />
          <template v-for="(node, i) in chart.nodes" :key="node.date">
            <line
              v-if="i > 0"
              :x1="chart.nodes[i - 1]!.x + '%'"
              :y1="chart.nodes[i - 1]!.y + '%'"
              :x2="node.x + '%'"
              :y2="node.y + '%'"
              class="path"
              :stroke-dasharray="node.gap ? '4 4' : undefined"
            />
            <circle v-if="chart.nodes.length <= 45" :cx="node.x + '%'" :cy="node.y + '%'" r="2.5" class="node" />
          </template>
          <line :x1="active.x + '%'" :x2="active.x + '%'" y1="0" y2="100%" class="cursor" />
          <circle :cx="active.x + '%'" :cy="active.y + '%'" r="5" class="node selected" />
        </svg>
      </div>
      <div class="row-between field-hint mono">
        <span>{{ start }}</span>
        <span v-if="start !== today">{{ today }}</span>
      </div>
      <div class="row-wrap field-hint">
        <span>{{ t('performance.low') }} <span class="mono">{{ formatSignedProfit(chart.low) }}</span></span>
        <span>{{ t('performance.high') }} <span class="mono">{{ formatSignedProfit(chart.high) }}</span></span>
      </div>
    </template>
    <div v-else class="empty field-hint">{{ t('performance.noValues') }}</div>
    <span class="field-hint">{{ t(fullHistory ? 'trend.totalHint' : 'performance.chartHint') }}</span>
  </section>
</template>

<style scoped>
.head {
  flex-wrap: wrap;
}

.total {
  font-size: 20px;
  overflow-wrap: anywhere;
}

.positive { color: var(--color-holding-gain-up); }
.negative { color: var(--color-holding-gain-down); }

.plot, .empty {
  height: 136px;
}

.empty {
  display: grid;
  place-content: center;
  border-radius: var(--radius-control);
  background: var(--color-canvas);
}

.plot {
  cursor: crosshair;
}

.guide { stroke: var(--color-divider); }
.baseline { stroke: var(--color-border-strong); }
.node { fill: var(--color-accent); }

.path {
  stroke: var(--color-accent);
  stroke-width: 2.25;
  stroke-linecap: round;
}

.cursor {
  stroke: var(--color-accent-bright);
  stroke-dasharray: 3 3;
}

.selected {
  stroke: var(--color-surface);
  stroke-width: 2;
}
</style>
