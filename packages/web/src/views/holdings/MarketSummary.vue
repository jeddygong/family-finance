<script setup lang="ts">
import { computed } from 'vue';
import { supportsBuiltInPrices, supportsMarketQuotes, type HoldingMarketStatus, type HoldingType } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { marketLabel } from './marketDisplay';
import MarketLabel from './MarketLabel.vue';

const props = defineProps<{ market: HoldingMarketStatus; type: HoldingType }>();
const auth = useAuthStore();
const { t, locale } = useI18n();
const manualType = computed(() => !supportsBuiltInPrices(props.type) &&
  ['manual', 'unsupported', 'settled'].includes(props.market.mode));
const hint = computed(() => {
  const { market, type } = props;
  if (manualType.value && !supportsMarketQuotes(type)) return t('quotes.manualHint');
  if (manualType.value) return t(type === 'gold' ? 'gold.manual' : 'quotes.manualOnly');
  if (market.mode === 'missing_units') return t(type === 'gold' ? 'gold.addUnits' : 'quotes.addUnits');
  if (market.mode === 'off') return t('quotes.enable');
  if (market.mode === 'manual') return t('quotes.addCode');
  if (market.mode !== 'ready') return t('quotes.noMatch');
  const parts = [
    marketLabel(market, type),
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
  <section class="market-strip" :aria-label="t('quotes.market')">
    <div class="market-copy">
      <MarketLabel :market="market" :type="type" detail />
      <span class="field-hint">{{ hint }}</span>
      <span v-if="market.provider === 'xaus'" class="field-hint">{{ t('gold.spotReference') }}</span>
      <span v-if="market.mode === 'ready' && market.error && market.error !== 'no_data'" class="warning" role="status">
        {{ t(`market.error.${market.error}`) }}
        {{ t('quotes.retained') }}
      </span>
    </div>
    <RouterLink v-if="auth.isAdmin && (type === 'gold' || !manualType) && market.mode !== 'off'" to="/settings#market-data">
      {{ t('market.title') }}
    </RouterLink>
  </section>
</template>

<style scoped>
.market-strip {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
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

.market-copy .quote { font-size: 14px; font-weight: 600; }
.warning { flex-basis: 100%; color: var(--color-amber); }
</style>
