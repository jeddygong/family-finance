<script setup lang="ts">
import { computed } from 'vue';
import {
  convertForeignCents,
  normalizeAmountText,
  toCents,
  validateValuationAmount,
  type CurrencyCode,
} from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';

const props = defineProps<{
  currency?: CurrencyCode;
  rate: string;
  label: string;
  placeholder?: string;
  error?: string;
  required?: boolean;
}>();
const amount = defineModel<string>({ required: true });
const { t } = useI18n();
const { currencyCode, currencySymbolFor, amountInputModeFor, amountPlaceholderFor, formatMoney } = useMoney();
const sourceCurrency = computed<CurrencyCode>(() => props.currency ?? 'USD');
const converted = computed(() => {
  if (validateValuationAmount(amount.value, sourceCurrency.value)) return null;
  return convertForeignCents(toCents(normalizeAmountText(amount.value)), props.rate, currencyCode.value);
});
</script>

<template>
  <el-form-item class="usd-field" :label="label" :error="error" :required="required">
    <div class="usd-pair">
      <el-input
        v-model="amount"
        :inputmode="amountInputModeFor(sourceCurrency)"
        class="mono"
        :placeholder="placeholder || amountPlaceholderFor(sourceCurrency)"
      >
        <template #prefix><span class="mono">{{ currencySymbolFor(sourceCurrency) }}</span></template>
      </el-input>
      <output aria-live="polite">
        <span class="field-hint">{{ t('usd.equivalent', { to: currencyCode }) }}</span>
        <strong class="mono">{{ converted == null ? '—' : formatMoney(converted) }}</strong>
      </output>
    </div>
  </el-form-item>
</template>

<style scoped>
.usd-field { container-type: inline-size; }
.usd-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.6rem; width: 100%; }
.usd-pair output {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 0.1rem 0.5rem; padding: 0.2rem 0.65rem; border-radius: var(--radius-control);
  line-height: 1.4; background: var(--color-surface-low); overflow-wrap: anywhere;
}
.usd-pair strong { color: var(--color-accent); font-size: 14px; }
.usd-field :deep(.el-form-item__error) { position: static; }
@container (max-width: 365px) {
  .usd-pair { align-items: center; }
  .usd-pair output { padding: 0 0.15rem; background: none; justify-content: flex-end; }
  .usd-pair .field-hint { font-size: 11px; }
}
</style>
