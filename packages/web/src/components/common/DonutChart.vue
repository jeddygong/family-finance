<script setup lang="ts">
import { computed } from 'vue';
import { useMoney } from '../../i18n/money';

const { formatMoney } = useMoney();

export interface DonutSegment {
  key: string;
  label: string;
  cents: number;
  percent: number;
  color: string;
}

const props = withDefaults(
  defineProps<{
    segments: ReadonlyArray<DonutSegment>;
    centerLabel: string;
    centerValue: string;
    masked?: boolean;
    size?: number;
  }>(),
  {
    size: 136,
  },
);

const radius = 50;
const strokeWidth = 14;
const circumference = 2 * Math.PI * radius;

const arcs = computed(() => {
  const total = props.segments.reduce((sum, item) => sum + Math.max(0, item.cents), 0);
  if (total <= 0) return [];
  let offset = 0;
  return props.segments
    .filter((item) => item.cents > 0)
    .map((item) => {
      const ratio = item.cents / total;
      const length = ratio * circumference;
      const arc = {
        ...item,
        dashArray: `${Math.max(2, length - 2)} ${circumference}`,
        dashOffset: -offset,
      };
      offset += length;
      return arc;
    });
});
</script>

<template>
  <div class="donut-layout">
    <div class="donut-ring" :style="{ width: `${size}px`, height: `${size}px` }">
      <svg :width="size" :height="size" viewBox="0 0 120 120" class="donut-svg">
        <circle
          cx="60"
          cy="60"
          :r="radius"
          fill="none"
          stroke="#e5eeff"
          :stroke-width="strokeWidth"
        />
        <circle
          v-for="arc in arcs"
          :key="arc.key"
          cx="60"
          cy="60"
          :r="radius"
          fill="none"
          :stroke="arc.color"
          :stroke-width="strokeWidth"
          :stroke-dasharray="arc.dashArray"
          :stroke-dashoffset="arc.dashOffset"
          stroke-linecap="butt"
          transform="rotate(-90 60 60)"
        />
      </svg>
      <div class="donut-center">
        <span class="donut-center-label">{{ centerLabel }}</span>
        <strong class="donut-center-value mono">{{ centerValue }}</strong>
      </div>
    </div>

    <div class="donut-legend">
      <div v-for="seg in segments" :key="seg.key" class="legend-row">
        <div class="legend-left">
          <span class="legend-pill" :style="{ background: seg.color }" />
          <span class="legend-label">{{ seg.label }}</span>
          <span class="legend-pct mono">{{ seg.percent }}%</span>
        </div>
        <span class="legend-amt mono">{{ masked ? '••••••' : formatMoney(seg.cents) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.donut-layout {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1.25rem;
}

.donut-ring {
  position: relative;
  flex-shrink: 0;
  margin: 0 auto;
}

.donut-svg {
  display: block;
}

.donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  pointer-events: none;
}

.donut-center-label {
  font-size: 11px;
  color: var(--color-muted);
}

.donut-center-value {
  font-size: 17px;
  font-weight: 700;
  color: var(--color-ink);
}

.donut-legend {
  flex: 1;
  min-width: 175px;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.legend-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 13px;
}

.legend-left {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}

.legend-pill {
  width: 4px;
  height: 14px;
  border-radius: 9999px;
  flex-shrink: 0;
}

.legend-label {
  font-weight: 600;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.legend-pct {
  font-size: 12px;
  color: var(--color-muted);
}

.legend-amt {
  margin-left: auto;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink-secondary);
}
</style>
