<script setup lang="ts">
import { computed, ref } from 'vue';
import { supportsBuiltInPrices, supportsMarketQuotes } from '@family-finance/shared';
import { ChartNoAxesCombined, RefreshCw } from 'lucide-vue-next';
import { ApiError } from '../../api/client';
import type { EnrichedHolding } from '../../api/holdings';
import { syncMarket } from '../../api/market';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';
import { marketLabel, syncFeedback } from './marketDisplay';

const props = defineProps<{ holdings: EnrichedHolding[]; detail?: boolean; loading: boolean; memberId?: string }>();
const emit = defineEmits<{ synced: [] }>();
const auth = useAuthStore();
const ui = useUiStore();
const { t, locale } = useI18n();
const refreshing = ref(false);
const instruments = computed(() => props.holdings.filter(item => supportsMarketQuotes(item.type)));
const linked = computed(() => instruments.value.filter((item) => item.market?.mode === 'ready'));
const canRefresh = computed(() => linked.value.some((item) => item.canEdit));
const issues = computed(() => linked.value.filter((item) => item.market?.error));
const market = computed(() => props.detail ? props.holdings[0]?.market : undefined);
const visible = computed(() => instruments.value.some((item) =>
  item.market && item.market.mode !== 'settled' &&
    (item.symbol || (props.detail && item.canEdit && supportsBuiltInPrices(item.type))),
));
const coded = computed(() => instruments.value.filter(item => item.symbol && item.market?.mode !== 'settled'));
const manualType = computed(() => coded.value.length > 0 && coded.value.every(item =>
  !supportsBuiltInPrices(item.type) && item.market?.mode === 'unsupported',
));
const title = computed(() => {
  if (manualType.value) return t('quotes.manual');
  if (!market.value) return t('quotes.market');
  const name = marketLabel(market.value);
  return market.value.mode === 'ready' ? t('quotes.linked', { provider: name }) : name;
});
const hint = computed(() => {
  if (manualType.value) {
    if (coded.value.every(item => item.type === 'gold')) return t('gold.manual');
    return t('quotes.manualOnly');
  }
  if (linked.value.length) {
    const parts = [t(linked.value[0]?.market?.autoSync ? 'market.daily' : 'quotes.onDemand')];
    if (market.value) {
      parts.push(market.value.quoteDate
        ? t('quotes.priceDate', { date: market.value.quoteDate })
        : t('quotes.pending'));
    } else {
      parts.push(t('quotes.ready', { count: linked.value.length, total: instruments.value.length }));
    }
    const latest = linked.value.reduce((time, { market }) =>
      Math.max(time, Date.parse(market?.lastAttemptAt ?? '') || 0), 0);
    if (latest) {
      const time = new Intl.DateTimeFormat(locale.value, {
        timeZone: auth.family?.timezone, dateStyle: 'medium', timeStyle: 'short',
      }).format(latest);
      parts.push(t('quotes.checked', { time }));
    }
    return parts.join(' · ');
  }
  const missing = instruments.value.filter((item) => item.market?.mode === 'missing_units');
  if (missing.length) return t(missing.every(item => item.type === 'gold') ? 'gold.addUnits' : 'quotes.addUnits');
  if (instruments.value.some((item) => item.market?.mode === 'off')) return t('quotes.enable');
  return t(market.value?.mode === 'manual' ? 'quotes.addCode' : 'quotes.noMatch');
});

async function refresh() {
  if (!canRefresh.value || refreshing.value || props.loading) return;
  refreshing.value = true;
  try {
    const { items } = await syncMarket(props.detail
      ? { holdingId: props.holdings[0]!.id }
      : { memberId: props.memberId || undefined });
    const { message, variant } = syncFeedback(items);
    ui.showToast(message, variant, 4200);
    emit('synced');
  } catch (error) {
    const limited = error instanceof ApiError && error.status === 429;
    ui.showToast(t(limited ? 'market.error.quota' : 'quotes.unconfirmed'), 'error', 5000);
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <section v-if="visible" class="market-strip" :aria-label="t('quotes.market')">
    <div class="market-copy">
      <h2>
        <ChartNoAxesCombined :size="16" aria-hidden="true" />
        {{ title }}
      </h2>
      <span class="field-hint">{{ hint }}</span>
      <span v-if="issues[0]?.market?.error" class="warning" role="status">
        <template v-if="!detail">
          {{ t('quotes.failed', { count: issues.length }) }} ·
          <RouterLink :to="{ path: '/holdings/' + issues[0].id, query: { memberId: memberId || undefined } }">{{ demoAwareLabel(issues[0].name) }}</RouterLink> ·
        </template>
        {{ t(`market.error.${issues[0].market.error}`) }}
        {{ t('quotes.retained') }}
      </span>
    </div>
    <div v-if="canRefresh || (auth.isAdmin && !manualType)" class="actions">
      <RouterLink v-if="auth.isAdmin" to="/settings#market-data">
        {{ t('market.title') }}
      </RouterLink>
      <el-button
        v-if="canRefresh"
        type="primary"
        plain
        :loading="refreshing"
        :disabled="loading"
        :icon="RefreshCw"
        @click="refresh"
      >
        {{ t(refreshing ? 'quotes.refreshing' : detail ? 'quotes.refreshOne' : 'quotes.refresh') }}
      </el-button>
    </div>
  </section>
</template>

<style scoped>
.market-strip, .actions, .market-copy h2 {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}

.market-strip {
  gap: 0.65rem 1rem;
  padding: 0.8rem 1rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  font-size: 13px;
  line-height: 1.55;
}

.market-copy {
  display: flex;
  align-items: baseline;
  flex: 1 1 20rem;
  flex-wrap: wrap;
  gap: 0.2rem 0.7rem;
  overflow-wrap: anywhere;
}

.market-copy h2 {
  gap: 0.4rem;
  font-size: 14px;
  margin: 0;
}

.market-copy svg { color: var(--color-accent); }
.warning { flex-basis: 100%; color: var(--color-amber); }
.actions { margin-left: auto; gap: 0.45rem 0.9rem; }
</style>
