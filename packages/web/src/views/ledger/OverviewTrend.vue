<script setup lang="ts">
import { computed, ref } from 'vue';
import type { WealthPoint } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useOverviewFormat } from './overviewFormat';
import { overviewPath } from './overviewPath';

const props = defineProps<{ history: WealthPoint[]; masked: boolean }>();
const { t, locale } = useI18n();
const { amount } = useOverviewFormat(() => props.masked);
const ranges = [
  { size: 6, label: 'overview.halfYear' },
  { size: 12, label: 'overview.year' },
  { size: 0, label: 'overview.all' },
] as const;
const range = ref<number>(6);
const selected = ref<number | null>(null);
const history = computed(() => props.history.slice(-range.value));
const axis = computed(() => {
  const values = history.value.map(point => point.netWorthCents / 100);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const interval = (max - min || Math.max(Math.abs(max) * .06, 3)) / 3;
  const magnitude = 10 ** Math.floor(Math.log10(interval));
  const step = Math.max(.01, Math.ceil(interval / magnitude) * magnitude);
  const unit = Math.max(.01, step / 10);
  const origin = Math.min(min, Math.max(max - 3 * step, Math.round((min + max - 3 * step) / 2 / unit) * unit));
  const formatter = new Intl.NumberFormat(locale.value, {
    notation: 'compact',
    maximumSignificantDigits: 4,
  });
  const marks = [3, 2, 1, 0].map(index => origin + index * step);
  const absolute = marks.map(value => formatter.format(value));
  // If e.g. four large amounts all round to 587.7M, show changes in the same currency.
  const relative = new Set(absolute).size < marks.length;
  const ticks = relative
    ? marks.map(value => formatter.format(Math.round((value - values[0]!) * 100) / 100))
    : absolute;
  return { ticks, origin, step, relative };
});

const points = computed(() => {
  const months = new Intl.DateTimeFormat(locale.value, { month: 'short', timeZone: 'UTC' });
  const dates = new Intl.DateTimeFormat(locale.value, {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
  return history.value.map(({ date, netWorthCents }, index) => {
    const x = history.value.length === 1 ? 50 : 100 * index / (history.value.length - 1);
    const y = 100 - 100 * (netWorthCents / 100 - axis.value.origin) / (3 * axis.value.step);
    return {
      x, y, date, value: amount(netWorthCents, { short: true }),
      label: months.format(new Date(date)),
      tooltip: dates.format(new Date(date)),
    };
  });
});
const line = computed(() => overviewPath(points.value));
const activeIndex = computed(() => Math.min(selected.value ?? Infinity, points.value.length - 1));
const active = computed(() => points.value[activeIndex.value]);
const labels = computed(() => {
  const last = points.value.length - 1;
  const count = Math.min(6, points.value.length);
  return Array.from({ length: count }, (_, i) => points.value[Math.round(i * last / (count - 1 || 1))]!);
});

function inspect(event: PointerEvent) {
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
  selected.value = Math.round(ratio * (points.value.length - 1));
}

function move(step: number) {
  selected.value = Math.max(0, Math.min(points.value.length - 1, activeIndex.value + step));
}
</script>

<template>
  <el-card class="trend" shadow="never">
    <header class="row-between">
      <h2 class="section-title">{{ t('overview.trend') }}</h2>
      <div class="periods segmented" role="group" :aria-label="t('performance.range')">
        <button
          v-for="item in ranges"
          :key="item.size"
          type="button"
          class="segmented-item"
          :class="{ active: range === item.size }"
          :aria-pressed="range === item.size"
          @click="range = item.size; selected = null"
        >{{ t(item.label) }}</button>
      </div>
    </header>
    <template v-if="active && points.length > 1">
      <div class="row-wrap">
        <strong class="mono total">{{ active.value }}</strong>
        <span class="mono field-hint">{{ active.tooltip }}</span>
      </div>
      <div class="chart field-hint mono">
        <div class="ticks" aria-hidden="true">
          <span v-for="(tick, index) in axis.ticks" :key="index">{{ masked ? '•••' : tick }}</span>
        </div>
        <div class="grid">
          <div
            class="plot"
            role="slider"
            tabindex="0"
            :aria-label="t('overview.trend')"
            :aria-valuemin="0"
            :aria-valuemax="points.length - 1"
            :aria-valuenow="activeIndex"
            :aria-valuetext="active.tooltip + ' ' + active.value"
            @pointermove="inspect"
            @pointerdown="inspect"
            @pointerleave="selected = null"
            @blur="selected = null"
            @keydown.left.prevent="move(-1)"
            @keydown.down.prevent="move(-1)"
            @keydown.right.prevent="move(1)"
            @keydown.up.prevent="move(1)"
            @keydown.home.prevent="selected = 0"
            @keydown.end.prevent="selected = points.length - 1"
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path :d="line" fill="none" class="path" vector-effect="non-scaling-stroke" />
              <line :x1="active.x" :x2="active.x" y1="0" y2="100" class="cursor" vector-effect="non-scaling-stroke" />
            </svg>
            <template v-if="points.length <= 12">
              <i v-for="p in points" :key="p.date" class="point" :style="{ left: p.x + '%', top: p.y + '%' }" />
            </template>
            <i class="point selected" :style="{ left: active.x + '%', top: active.y + '%' }" />
            <span v-for="p in labels" :key="p.date" class="label" :style="{ left: p.x + '%' }">
              {{ p.label }}
            </span>
          </div>
        </div>
      </div>
      <small v-if="points[0] && axis.relative && !masked" class="field-hint">
        {{ t('overview.relativeAxis', { date: points[0].tooltip }) }}
      </small>
    </template>
    <div v-else class="empty field-hint">{{ t('overview.shortHistory') }}</div>
  </el-card>
</template>

<style scoped>
.trend { min-width: 0; }
.trend :deep(.el-card__body) {
  display: flex;
  flex-direction: column;
  gap: .65rem;
  height: 100%;
}
header { flex-wrap: wrap; }
.total { font-size: 20px; line-height: 26px; overflow-wrap: anywhere; }
.chart {
  display: flex;
  flex: 1;
  gap: .65rem;
  margin: .6rem 0 1.7rem;
}
.ticks {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: space-between;
}
.ticks span { line-height: 0; }
.grid {
  flex: 1;
  display: grid;
  min-width: 0;
  border-bottom: 1px solid var(--color-border-strong);
  background: linear-gradient(var(--color-divider) 1px, transparent 1px) 0 0 / 100% 33.333% repeat-y;
}
.plot {
  position: relative;
  margin: 0 1rem;
  min-height: 112px;
  cursor: crosshair;
  touch-action: pan-y;
}
.plot > * { pointer-events: none; }
.plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.path { stroke: var(--color-accent); stroke-width: 2.25; stroke-linecap: round; }
.cursor { stroke: var(--color-accent-bright); stroke-dasharray: 3 3; }
.point {
  position: absolute;
  width: 5px;
  height: 5px;
  background: var(--color-accent);
  border-radius: 50%;
  transform: translate(-50%, -50%);
}
.point.selected {
  width: 10px;
  height: 10px;
  border: 2px solid var(--color-surface);
}
.label {
  position: absolute;
  top: calc(100% + 6px);
  transform: translateX(-50%);
  white-space: nowrap;
}
.empty {
  flex: 1;
  min-height: 136px;
  display: grid;
  place-content: center;
  text-align: center;
  padding: .75rem;
  background: var(--color-canvas);
  border-radius: var(--radius-control);
}
@media (max-width: 440px) {
  .chart { gap: .4rem; font-size: 11px; }
}
</style>
