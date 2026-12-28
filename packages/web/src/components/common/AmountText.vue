<script setup lang="ts">
import { computed } from 'vue';
import { useMoney } from '../../i18n/money';

const { formatMoney, formatSignedProfit } = useMoney();

const props = withDefaults(
  defineProps<{
    cents: number;
    masked?: boolean;
    mode?: 'plain' | 'income' | 'expense' | 'balance' | 'holding-gain';
  }>(),
  {
    mode: 'plain',
  },
);

const formatted = computed(() => {
  if (props.masked) return '••••••';
  if (props.mode === 'holding-gain') {
    return formatSignedProfit(props.cents);
  }
  return formatMoney(props.cents);
});

const colorClass = computed(() => {
  if (props.mode === 'income') return 'tone-income';
  if (props.mode === 'expense') return 'tone-expense';
  if (props.mode === 'balance') {
    if (props.cents > 0) return 'tone-income';
    if (props.cents < 0) return 'tone-expense';
    return 'tone-neutral';
  }
  if (props.mode === 'holding-gain') {
    if (props.cents > 0) return 'tone-gain-up';
    if (props.cents < 0) return 'tone-gain-down';
    return 'tone-neutral';
  }
  return 'tone-neutral';
});
</script>

<template>
  <span class="amount-text mono" :class="colorClass">{{ formatted }}</span>
</template>

<style scoped>
.amount-text {
  font-variant-numeric: tabular-nums;
}

.tone-neutral {
  color: var(--color-ink);
}

.tone-income {
  color: var(--color-ledger-income);
}

.tone-expense {
  color: var(--color-ledger-expense);
}

.tone-gain-up {
  color: var(--color-holding-gain-up);
}

.tone-gain-down {
  color: var(--color-holding-gain-down);
}
</style>
