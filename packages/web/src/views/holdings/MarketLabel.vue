<script setup lang="ts">
import type { HoldingMarketStatus } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { marketLabel } from './marketDisplay';

defineProps<{ market: HoldingMarketStatus; valuationDate: string | null }>();
const { t } = useI18n();
</script>

<template>
  <span class="quote" :class="{ muted: market.mode !== 'ready' }">
    {{ marketLabel(market) }}
    <template v-if="market.mode === 'ready'">
      <span v-if="market.quoteDate && market.quoteDate !== valuationDate">
        · {{ t('quotes.priceDate', { date: market.quoteDate }) }}
      </span>
      <span v-if="!market.quoteDate && !market.error"> · {{ t('quotes.pending') }}</span>
      <span v-if="market.error" class="issue">{{ t(`market.error.${market.error}`) }}</span>
    </template>
  </span>
</template>

<style scoped>
.quote {
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-accent);
  overflow-wrap: anywhere;
}
.quote.muted { color: var(--color-muted); }
.issue { display: block; color: var(--color-amber); }
</style>
