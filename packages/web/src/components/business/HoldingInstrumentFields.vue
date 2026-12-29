<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Info } from 'lucide-vue-next';
import {
  MESSAGES, supportsBuiltInPrices, supportsMarketQuotes, validInstrumentField, type HoldingType, type MarketCapabilities,
} from '@family-finance/shared';
import { fetchMarketCapabilities } from '../../api/market';
import { useI18n } from '../../i18n';
import { localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { instrumentHint } from '../../views/holdings/instrumentForm';
import ExchangePicker from './ExchangePicker.vue';

const props = defineProps<{ type: HoldingType; hasUnits: boolean; settled?: boolean }>();
const symbol = defineModel<string>('symbol', { required: true });
const exchange = defineModel<string>('exchange', { required: true });
const { t } = useI18n();
const { currencyCode } = useMoney();
const source = ref<MarketCapabilities | null>();
const builtIn = computed(() => supportsBuiltInPrices(props.type));
const custom = computed(() => source.value?.globalProvider === 'custom');
const initialType = props.type;
const savedExchange = exchange.value;
const legacyMarket = computed(() => props.type === initialType && !!savedExchange && !builtIn.value && !custom.value);
const showExchange = computed(() => supportsMarketQuotes(props.type) && (builtIn.value || custom.value || legacyMarket.value));
const example = computed(() => {
  if (currencyCode.value === 'CNY' && builtIn.value) {
    return props.type === 'fund' ? '000001' : props.type === 'stock' ? '600000' : '510300';
  }
  if (currencyCode.value === 'USD' && props.type === 'stock') return 'AAPL';
  return t('position.codePlaceholder');
});

// Keep values in the open form when switching back, but never submit a stock
// exchange hidden behind a different product type.
const marketDrafts = new Map<HoldingType, string>();
watch(() => props.type, (next, previous) => {
  marketDrafts.set(previous, exchange.value);
  exchange.value = marketDrafts.get(next) ?? '';
});

onMounted(async () => {
  // Read only household capabilities. Typing never sends a symbol or requests a price.
  try {
    source.value = await fetchMarketCapabilities();
  } catch {
    source.value = null;
  }
});
const error = computed(() => validInstrumentField(exchange.value) ? '' : localizeMessage(MESSAGES.invalidExchange));
const hint = computed(() => {
  if (props.settled || source.value === undefined || error.value) return null;
  const instrument = { type: props.type, symbol: symbol.value.trim(), exchange: exchange.value.trim() };
  return instrumentHint(instrument, currencyCode.value, source.value, props.hasUnits);
});
const suggestUnits = computed(() => hint.value?.suggestUnits ?? false);
defineExpose({ suggestUnits });
</script>

<template>
  <div class="form-grid instrument-fields" :class="{ 'form-grid-2': showExchange }">
    <el-form-item :label="t(builtIn ? 'position.symbol' : 'position.productCode')">
      <el-input v-model="symbol" clearable maxlength="32" :placeholder="example" />
    </el-form-item>
    <el-form-item
      v-if="showExchange"
      :label="t(!builtIn && custom ? 'quotes.customMarket' : 'position.market')"
      :error="error"
    >
      <ExchangePicker v-if="builtIn" :key="type" v-model="exchange" :type="type" />
      <el-input v-else v-model="exchange" clearable :placeholder="t('position.customPlaceholder')" />
    </el-form-item>
  </div>
  <div v-if="hint?.text" class="field-hint quote-hint" role="status">
    <Info :size="15" aria-hidden="true" />
    <span>{{ hint.text }}<template v-if="legacyMarket"> {{ t('quotes.preserved') }}</template></span>
  </div>
</template>

<style scoped>
.instrument-fields { row-gap: 0; }
.instrument-fields :deep(.el-autocomplete) { width: 100%; }
.instrument-fields :deep(.el-form-item__error) { position: static; }
.quote-hint {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  margin: -0.35rem 0 1rem;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
.quote-hint svg { flex: none; margin-top: 0.15rem; }
</style>
