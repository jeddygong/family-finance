<script setup lang="ts">
import { computed } from 'vue';
import { isWealthType } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { useI18n } from '../../i18n';

const props = defineProps<{
  holding: Pick<EnrichedHolding, 'type' | 'symbol' | 'exchange' | 'salesCode' | 'chinaWealthRegCode'>;
}>();
const { t } = useI18n();
const codes = computed(() => {
  const { type, symbol, exchange, salesCode, chinaWealthRegCode } = props.holding;
  if (!isWealthType(type)) {
    return symbol ? [{ label: t('bankSales.product'), value: [symbol, exchange].filter(Boolean).join(' · ') }] : [];
  }

  const rows = [];
  if (salesCode) {
    rows.push({ label: t('bankSales.bankCode'), value: salesCode });
  } else if (symbol) {
    // Legacy holdings may only have a product or share class code.
    rows.push({ label: t(chinaWealthRegCode ? 'wealth.share' : 'bankSales.product'), value: symbol });
  }
  if (chinaWealthRegCode) rows.push({ label: t('bankSales.registration'), value: chinaWealthRegCode });
  return rows;
});
</script>

<template>
  <dl v-if="codes.length" class="product-codes" :class="{ 'single-code': !isWealthType(holding.type) }">
    <div v-for="code in codes" :key="code.label">
      <dt>{{ code.label }}</dt>
      <dd class="mono">{{ code.value }}</dd>
    </div>
  </dl>
  <span v-else class="no-code">—</span>
</template>

<style scoped>
.product-codes {
  display: grid;
  gap: 0.35rem;
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: normal;
}
dt, .no-code { color: var(--color-muted); }
dd { margin: 0; color: var(--color-ink-variant); }
@media (min-width: 1024px) {
  dt { font-size: 11px; }
  .single-code dt { display: none; }
}
@media (max-width: 1023px) {
  .product-codes > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.15rem 0.5rem; }
  .no-code { display: none; }
}
</style>
