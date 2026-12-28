<script setup lang="ts">
import { computed } from 'vue';
import type { HoldingType } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';

const props = defineProps<{ type: HoldingType }>();
const symbol = defineModel<string>('symbol', { required: true });
const exchange = defineModel<string>('exchange', { required: true });
const { t } = useI18n();
const { currencyCode } = useMoney();
const example = computed(() => {
  if (currencyCode.value === 'CNY') {
    if (props.type === 'fund') return ['000001', 'CN'];
    if (props.type === 'stock') return ['600000', 'SH'];
    if (props.type === 'etf') return ['510300', 'SH'];
  }
  return ['AAPL', 'NASDAQ'];
});
</script>

<template>
  <div class="form-grid form-grid-2 instrument-fields">
    <el-form-item :label="t('position.symbol')">
      <el-input v-model="symbol" clearable maxlength="32" :placeholder="example[0]" />
    </el-form-item>
    <el-form-item :label="t('position.market')">
      <el-input v-model="exchange" clearable maxlength="32" :placeholder="example[1]" />
    </el-form-item>
  </div>
  <p v-if="symbol.trim() || ['fund', 'stock', 'etf'].includes(type)" class="field-hint quote-hint">
    {{ t('quotes.codeHint') }}
  </p>
</template>

<style scoped>
.instrument-fields {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.quote-hint {
  margin: -0.4rem 0 1rem;
  line-height: 1.5;
}
</style>
