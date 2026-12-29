<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowRight } from 'lucide-vue-next';
import { useI18n } from '../../i18n';
import { useOverviewFormat } from './overviewFormat';

export interface OverviewSlice {
  key: string;
  label: string;
  cents: number;
  color?: string;
}

const props = defineProps<{
  title: string;
  caption: string;
  empty: string;
  kind: 'assets' | 'holdings' | 'expenses';
  rows: OverviewSlice[];
  masked: boolean;
}>();
const emit = defineEmits<{ open: [keys?: string[]] }>();

const { t } = useI18n();
const { amount, share } = useOverviewFormat(() => props.masked);
const assetColors: Record<string, string> = {
  holdings: 'var(--color-accent)',
  liquid: 'var(--color-emerald)',
  other: 'var(--color-ink)',
};
const expenseColors = [
  'var(--color-accent)', 'var(--color-emerald)', 'var(--color-ink)', 'var(--color-accent-bright)',
];
const activeIndex = ref<number | null>(null);
const total = computed(() => props.rows.reduce((sum, row) => sum + row.cents, 0));
const arcs = computed(() => {
  if (!total.value) return [];

  // Keep every category in the denominator and make the tail inspectable.
  const limit = props.rows.length > 4 ? 3 : props.rows.length;
  const slices = props.rows.slice(0, limit).map(row => ({ ...row, keys: [row.key] }));
  if (props.rows.length > limit) {
    const tail = props.rows.slice(limit);
    slices.push({
      key: 'remaining',
      label: t('overview.remaining'),
      keys: tail.map(row => row.key),
      cents: tail.reduce((sum, row) => sum + row.cents, 0),
    });
  }
  let offset = 0;
  return slices.map((row, index) => {
    const length = 100 * row.cents / total.value;
    const gap = length === 100 ? 0 : Math.min(.64, length / 4);
    const arc = {
      ...row,
      color: row.color ?? (props.kind === 'expenses' ? expenseColors[index] : assetColors[row.key])
        ?? 'var(--color-muted)',
      length: length - gap,
      start: offset + gap / 2,
      value: amount(row.cents),
      share: share(row.cents, total.value),
    };
    offset += length;
    return arc;
  });
});
const active = computed(() => activeIndex.value === null ? null : arcs.value[activeIndex.value]);
const center = computed(() => amount(active.value?.cents ?? total.value, { short: true }));
</script>

<template>
  <el-card class="donut-card" shadow="never">
    <div class="stack-md">
      <h2 class="section-title">
        <button type="button" class="chart-title row-between" @click="emit('open')">
          {{ title }}
          <span class="mini-link">
            {{ t('overview.viewAll') }} <ArrowRight :size="14" :stroke-width="1.75" aria-hidden="true" />
          </span>
        </button>
      </h2>
      <div v-if="arcs.length" class="chart-content">
        <div class="ring">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <g fill="none" stroke-width="14" transform="rotate(-90 60 60)">
              <circle cx="60" cy="60" r="50" stroke="var(--color-surface-container)" />
              <circle
                v-for="(arc, index) in arcs"
                :key="arc.key"
                cx="60" cy="60" r="50" pathLength="100"
                :stroke="arc.color"
                :stroke-dasharray="arc.length + ' 100'"
                :stroke-dashoffset="-arc.start"
                class="segment"
                :class="{ highlighted: active === arc }"
                @pointerenter="activeIndex = index"
                @pointerleave="activeIndex = null"
                @click="emit('open', arc.keys)"
              />
            </g>
          </svg>
          <button type="button" class="center" @click="emit('open')">
            <span class="field-hint">{{ active?.label ?? caption }}</span>
            <strong class="mono" :style="{ fontSize: `clamp(10px, ${104 / center.length}cqi, 17px)` }">
              {{ center }}
            </strong>
          </button>
        </div>
        <div class="legend">
          <button
            v-for="(arc, index) in arcs"
            :key="arc.key"
            type="button"
            class="legend-row"
            :class="{ highlighted: active === arc }"
            @pointerenter="activeIndex = index"
            @pointerleave="activeIndex = null"
            @focus="activeIndex = index"
            @blur="activeIndex = null"
            @click="emit('open', arc.keys)"
          >
            <span class="legend-left">
              <i :style="{ backgroundColor: arc.color }" />
              <span>{{ arc.label }}</span>
              <span class="field-hint mono">{{ arc.share }}</span>
            </span>
            <strong class="mono">{{ arc.value }}</strong>
          </button>
        </div>
      </div>
      <el-empty v-else :description="empty" :image-size="64">
        <slot />
      </el-empty>
    </div>
  </el-card>
</template>

<style scoped>
.donut-card { min-width: 0; }
.donut-card :deep(.el-card__body) { container-type: inline-size; }
button {
  background: none;
  border: 0;
  padding: 0;
  font-weight: inherit;
  line-height: inherit;
}
.chart-title {
  text-align: left;
  width: 100%;
}
.mini-link {
  display: inline-flex;
  align-items: center;
  gap: .25rem;
  font-size: 12px;
  color: var(--color-accent);
  white-space: nowrap;
}
.chart-title:hover { color: var(--color-accent); }
.chart-content {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1.25rem;
}
.ring {
  container-type: inline-size;
  position: relative;
  flex: 0 0 136px;
  aspect-ratio: 1;
  margin: 0 auto;
}
.ring svg { display: block; width: 100%; }
.segment { cursor: pointer; }
.segment.highlighted { stroke-width: 17px; }
.center {
  position: absolute;
  inset: 17%;
  border-radius: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: .15rem;
  line-height: 1.25;
}
.center strong {
  letter-spacing: -.025em;
  font-weight: 700;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.center span {
  font-size: 11px;
  max-width: 94%;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.legend {
  flex: 1 0 min(100%, 190px);
  container-type: inline-size;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: .3rem;
}
.legend-row {
  text-align: left;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: .125rem .5rem;
  padding: .16rem 0;
  border-radius: var(--radius-control);
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.legend-left {
  display: inline-flex;
  align-items: center;
  gap: .45rem;
  min-width: 0;
}
.legend-left i {
  flex: none;
  width: 4px;
  height: 14px;
  border-radius: var(--radius-pill);
}
.legend-left .field-hint { font-weight: 400; white-space: nowrap; }
.legend-row strong {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink-secondary);
  margin-left: auto;
  max-width: 100%;
}
.legend-row.highlighted {
  background-color: var(--color-surface-hover);
  color: var(--color-accent);
}
@container (min-width: 328px) and (max-width: 370px) {
  .chart-content { gap: .8rem; }
  .ring { flex-basis: 124px; }
}
@container (max-width: 215px) {
  .mini-link { font-size: 0; }
  .legend-row { gap: .125rem .3rem; font-size: 12px; }
  .legend-left { gap: .3rem; }
  .legend-left .field-hint { font-size: 11px; }
}
@container (max-width: 205px) {
  .legend-row { flex-wrap: nowrap; }
  .legend-left {
    display: grid;
    grid-template-columns: 4px minmax(0, 1fr);
    row-gap: 0;
    line-height: 16px;
  }
  .legend-left i { grid-row: span 2; height: 26px; }
  .legend-row strong { flex: none; max-width: 70%; }
}
@media (max-width: 1023px) {
  .legend-row { min-height: 32px; }
}
</style>
