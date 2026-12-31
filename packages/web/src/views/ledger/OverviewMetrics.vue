<script setup lang="ts">
import { computed } from 'vue';
import { Coins, Layers, TrendingUp, Wallet } from 'lucide-vue-next';
import type { WealthOverview } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { useOverviewFormat } from './overviewFormat';

const props = defineProps<{
  wealth: WealthOverview;
  holdings: EnrichedHolding[];
  masked: boolean;
  memberId: string;
}>();
const emit = defineEmits<{ open: [kind: 'assets' | 'holdings' | 'liquid' | 'worth'] }>();
const { t, locale } = useI18n();
const { amount, share } = useOverviewFormat(() => props.masked);

const metrics = computed(() => {
  const { current, history } = props.wealth;
  const previous = history.at(-2);
  const change = previous ? current.totalAssetsCents - previous.totalAssetsCents : null;
  const comparison = previous && locale.value === 'en' ? t('overview.changeMonth', {
    month: new Intl.DateTimeFormat(locale.value, { month: 'short', timeZone: 'UTC' }).format(new Date(previous.date)),
  }) : t('overview.change');
  const count = props.holdings.length;
  const gains = props.holdings.flatMap(({ summary }) => summary.dailyGainCents ?? []);
  const gain = gains.length ? gains.reduce((sum, value) => sum + value, 0) : null;
  return [
    {
      id: 'assets', label: t(props.memberId ? 'overview.totalAssets' : 'overview.assets'),
      icon: Wallet, tone: 'blue', value: amount(current.totalAssetsCents),
      caption: comparison, detail: amount(change, { signed: true, short: true }),
    },
    {
      id: 'holdings', label: t('overview.holdings'), icon: TrendingUp, tone: 'plain',
      value: amount(current.holdingsCents),
      caption: gains.length && gains.length < count
        ? t('overview.partial', { covered: gains.length, count })
        : t('overview.daily'),
      detail: count && gain == null && !props.masked ? t('returns.pending') : amount(gain, { signed: true }),
      color: props.masked || !gain ? '' : gain > 0 ? 'gain' : 'loss',
    },
    {
      id: 'liquid', label: t('overview.liquid'), icon: Coins, tone: 'emerald', value: amount(current.liquidCents),
      caption: t('overview.share'), detail: share(current.liquidCents, current.totalAssetsCents),
    },
    {
      id: 'worth', label: t(props.memberId ? 'overview.netWorth' : 'overview.worth'),
      icon: Layers, tone: 'blue', value: amount(current.netWorthCents),
      caption: t('overview.debt'), detail: amount(current.liabilitiesCents, { short: true }),
    },
  ] as const;
});

const longestAmount = computed(() => Math.max(
  ...metrics.value.slice(1).map(item => Math.max(item.value.length, item.detail.length)),
));
</script>

<template>
  <div class="desktop-only metrics-grid-4 metrics">
    <button
      v-for="metric in metrics"
      :key="metric.id"
      type="button"
      class="metric-card metric"
      :class="metric.id"
      @click="emit('open', metric.id)"
    >
      <span class="metric-top">
        <span class="metric-label">{{ metric.label }}</span>
        <span class="metric-icon" :class="'metric-icon-' + metric.tone">
          <component :is="metric.icon" :size="16" :stroke-width="1.75" aria-hidden="true" />
        </span>
      </span>
      <strong class="metric-value" :style="{ '--digits': metric.value.length }">
        {{ metric.value }}
      </strong>
      <span class="metric-foot">
        <span>{{ metric.caption }}</span>
        <b class="mono" :class="'color' in metric ? metric.color : ''">{{ metric.detail }}</b>
      </span>
    </button>
  </div>

  <div class="mobile-only hero-dark-card">
    <button class="metric assets" type="button" @click="emit('open', 'assets')">
      <span class="row-between">
        <span>{{ metrics[0].label }}</span>
        <span class="hero-pill">{{ metrics[0].caption }} <b class="mono">{{ metrics[0].detail }}</b></span>
      </span>
      <strong class="hero-balance mono" :style="{ '--digits': metrics[0].value.length }">
        {{ metrics[0].value }}
      </strong>
    </button>
    <div class="hero-dark-subpanel" :class="{ wide: longestAmount > 11, extra: longestAmount > 13 }">
      <button
        v-for="metric in metrics.slice(1)"
        :key="metric.id"
        class="metric"
        :class="metric.id"
        type="button"
        @click="emit('open', metric.id)"
      >
        <span class="hero-label">{{ metric.id === 'worth' ? t('overview.netWorth') : metric.label }}</span>
        <strong class="mono" :style="{ '--digits': metric.value.length }">{{ metric.value }}</strong>
        <span class="hero-caption">
          {{ metric.caption }}
          <b class="mono" :class="'color' in metric ? metric.color : ''">{{ metric.detail }}</b>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.metric {
  min-width: 0;
  text-align: left;
  container-type: inline-size;
}

.metric-card { justify-content: flex-start; }
.metric-label { text-transform: uppercase; }
.metric-value { font-size: clamp(14px, calc(164cqi / var(--digits)), 25px); }
.liquid .metric-value { color: var(--color-emerald); }
.metric-foot { flex-wrap: wrap; }
.metric-foot b { font-weight: 600; }
.gain { color: var(--color-holding-gain-up); }
.loss { color: var(--color-holding-gain-down); }

.hero-dark-card .metric {
  padding: 0;
  border: none;
  background: transparent;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}
.hero-dark-card .row-between { flex-wrap: wrap; gap: 0.35rem; }

.hero-pill {
  padding: 0.18rem 0.6rem;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 11px;
}

.hero-balance {
  display: block;
  margin-top: 0.65rem;
  font-size: clamp(18px, calc(162cqi / var(--digits)), 30px);
  line-height: 36px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: #fff;
}

.hero-dark-subpanel {
  display: grid;
  gap: 0.5rem;
  grid-template-columns: repeat(var(--columns, 3), minmax(0, 1fr));
}

.hero-dark-subpanel .metric {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 0.25rem;
  font-size: 11px;
  line-height: 1.4;
}

.hero-dark-subpanel strong {
  color: #fff;
  font-size: clamp(11px, calc(164cqi / var(--digits)), 14px);
}

.hero-caption b {
  display: block;
  font-weight: 500;
  color: #fff;
}

.hero-dark-subpanel .liquid strong { color: #6ee7b7; }
.hero-caption b.gain { color: var(--color-holding-gain-up-light); }
.hero-caption b.loss { color: var(--color-holding-gain-down-light); }

@container overview (max-width: 500px) {
  .hero-dark-subpanel.extra { --columns: 1; }
}
@container overview (max-width: 340px) {
  .hero-dark-subpanel { padding: 0.7rem; gap: 0.35rem; }
  .hero-dark-subpanel.wide { --columns: 1; }
}

@container overview (max-width: 500px) {
  @container (min-width: 180px) {
    .hero-dark-subpanel strong { grid-area: 1 / 2; text-align: right; }
    .hero-label { align-self: center; }
    .hero-caption { grid-column: 1 / 3; text-align: right; }
    .hero-caption b { display: inline; }
  }
}
</style>
