<script setup lang="ts">
import AmountText from '../../components/common/AmountText.vue';
import { useMoney } from '../../i18n/money';

defineProps<{ cents: number | null; rate: number | null; masked: boolean; inline?: boolean }>();
const { formatRate } = useMoney();
</script>

<template>
  <span v-if="cents != null" class="gain-cell" :class="{ inline }">
    <AmountText :masked="masked" :cents="cents" :mode="masked ? 'plain' : 'holding-gain'" class="gain-amount" />
    <span v-if="!masked && rate != null" class="gain-pct mono">{{ formatRate(rate) }}</span>
  </span>
  <span v-else class="gain-missing">—</span>
</template>

<style scoped>
.gain-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.1rem;
}

.gain-amount {
  font-size: 13px;
  font-weight: 700;
}

.gain-pct,
.gain-missing {
  color: var(--color-muted);
  font-size: 11px;
}

.gain-cell.inline {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.15rem 0.5rem;
}

.inline .gain-amount {
  font-size: 14px;
}

@media (max-width: 520px) {
  .gain-cell {
    margin-left: auto;
    justify-content: flex-end;
  }
}
</style>
