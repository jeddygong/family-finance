<script setup lang="ts">
import { computed } from 'vue';
import { supportsBuiltInPrices, supportsMarketQuotes, type HoldingMarketStatus, type HoldingType } from '@family-finance/shared';
import { ChartNoAxesCombined } from 'lucide-vue-next';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { marketLabel } from './marketDisplay';

const props = defineProps<{ market: HoldingMarketStatus; type: HoldingType; symbol: string; canEdit: boolean }>();
const auth = useAuthStore();
const { t, locale } = useI18n();
const visible = computed(() => supportsMarketQuotes(props.type) &&
  (props.symbol || (props.canEdit && supportsBuiltInPrices(props.type))));
const manualType = computed(() => props.market.mode === 'unsupported' && !supportsBuiltInPrices(props.type));
const title = computed(() => {
  const provider = marketLabel(props.market, props.type);
  return props.market.mode === 'ready' ? t('quotes.linked', { provider }) : provider;
});
const hint = computed(() => {
  const { market, type } = props;
  if (manualType.value) return t(type === 'gold' ? 'gold.manual' : 'quotes.manualOnly');
  if (market.mode === 'missing_units') return t(type === 'gold' ? 'gold.addUnits' : 'quotes.addUnits');
  if (market.mode === 'off') return t('quotes.enable');
  if (market.mode === 'manual') return t('quotes.addCode');
  if (market.mode !== 'ready') return t('quotes.noMatch');
  const parts = [
    t(market.autoSync ? 'market.daily' : 'quotes.onDemand'),
    market.quoteDate ? t('quotes.priceDate', { date: market.quoteDate }) : t('quotes.pending'),
  ];
  if (market.lastAttemptAt) {
    const time = new Intl.DateTimeFormat(locale.value, {
      timeZone: auth.family?.timezone, dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(market.lastAttemptAt));
    parts.push(t('quotes.checked', { time }));
  }
  return parts.join(' · ');
});
</script>

<template>
  <section v-if="visible" class="market-strip" :aria-label="t('quotes.market')">
    <div class="market-copy">
      <h2>
        <ChartNoAxesCombined :size="16" aria-hidden="true" />
        {{ title }}
      </h2>
      <span class="field-hint">{{ hint }}</span>
      <span v-if="market.mode === 'ready' && market.error" class="warning" role="status">
        {{ t(`market.error.${market.error}`) }}
        {{ t('quotes.retained') }}
      </span>
    </div>
    <RouterLink v-if="auth.isAdmin && !manualType" to="/settings#market-data">
      {{ t('market.title') }}
    </RouterLink>
  </section>
</template>

<style scoped>
.market-strip, .market-copy h2 {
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
</style>
