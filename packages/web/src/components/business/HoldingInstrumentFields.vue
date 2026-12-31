<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Info } from 'lucide-vue-next';
import {
  MESSAGES,
  bankForInstitution,
  isWealthType,
  marketRoute,
  supportsChinaWealth,
  supportsBuiltInPrices,
  supportsMarketQuotes,
  validInstrumentField,
  type CurrencyCode,
  type HoldingType,
  type MarketCapabilities,
} from '@family-finance/shared';
import { fetchMarketCapabilities } from '../../api/market';
import { isDemo } from '../../demo-mode';
import BankWealthFields from './BankWealthFields.vue';
import type { SavedBankLink } from '../../views/holdings/useBankProduct';
import { useDictionaryStore } from '../../stores/dictionary';
import NavPreviewPanel from './NavPreviewPanel.vue';
import { useI18n } from '../../i18n';
import { localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { instrumentCodes, instrumentHint } from '../../views/holdings/instrumentForm';
import ExchangePicker from './ExchangePicker.vue';

const props = defineProps<{
  type: HoldingType;
  institutionId: string;
  currency?: CurrencyCode;
  hasUnits: boolean;
  settled?: boolean;
  lookupFund?: boolean;
  existing?: SavedBankLink;
}>();
const emit = defineEmits<{ currency: [value: 'CNY' | 'USD'] }>();
const salesCode = defineModel<string>('salesCode', { required: true });
const symbol = defineModel<string>('symbol', { required: true });
const exchange = defineModel<string>('exchange', { required: true });
const registration = defineModel<string>('registration', { required: true });
const { t } = useI18n();
const { currencyCode } = useMoney();
const dictionary = useDictionaryStore();
const effectiveCurrency = computed<CurrencyCode>(() => props.currency ?? currencyCode.value);
const isForeign = computed(() => effectiveCurrency.value !== currencyCode.value);
const source = ref<MarketCapabilities | null>();
const builtIn = computed(() => supportsBuiltInPrices(props.type));
const custom = computed(() => source.value?.globalProvider === 'custom');
const initialType = props.type;
const savedExchange = exchange.value;
const legacyMarket = computed(() => props.type === initialType && !!savedExchange && !builtIn.value && !custom.value);
const showExchange = computed(() => supportsMarketQuotes(props.type) && (builtIn.value || custom.value || legacyMarket.value));
const example = computed(() => {
  if (effectiveCurrency.value === 'CNY' && builtIn.value) {
    return props.type === 'fund' ? '000001' : props.type === 'stock' ? '600000' : '510300';
  }
  if (effectiveCurrency.value === 'USD' && props.type === 'stock') return 'AAPL';
  return t('position.codePlaceholder');
});

// Keep values in the open form when switching back, but never submit a stock
// exchange hidden behind a different product type.
const marketDrafts = new Map<HoldingType, string>();
watch(() => props.type, (next, previous) => {
  marketDrafts.set(previous, exchange.value);
  exchange.value = marketDrafts.get(next) ?? '';
  // Never send a saved share code to another feed when changing product type.
  if (isWealthType(previous) && !isWealthType(next)) {
    symbol.value = '';
    salesCode.value = '';
  }
});
const bank = computed(() => supportsChinaWealth(props.type, effectiveCurrency.value, currencyCode.value));
watch([bank, effectiveCurrency], ([eligible, currency], [, previous]) => {
  if (!eligible || currency !== previous) {
    if (registration.value) symbol.value = '';
    registration.value = '';
  }
});
const wealthEnabled = computed(() => !!(bank.value && !isDemo && !props.settled && source.value?.chinaWealthEnabled));
const bankEnabled = computed(() => !!(currencyCode.value === 'CNY' && source.value?.bankEnabled && !isDemo));
const distributor = computed(() => bankEnabled.value ? bankForInstitution(
  dictionary.institutions.find(inst => inst.id === props.institutionId)?.name ?? '',
) : undefined);
const available = computed(() => !!distributor.value && !props.settled &&
  (distributor.value !== 'cmb' || source.value?.cmbAvailable !== false));
const wealth = ref<InstanceType<typeof BankWealthFields>>();

onMounted(async () => {
  try {
    source.value = await fetchMarketCapabilities();
  } catch {
    source.value = null;
  }
});
const error = computed(() => validInstrumentField(exchange.value) ? '' : localizeMessage(MESSAGES.invalidExchange));
const instrument = computed(() => ({
  type: props.type,
  ...instrumentCodes({
    type: props.type, salesCode: salesCode.value, symbol: symbol.value, exchange: exchange.value,
    chinaWealthRegCode: registration.value,
  }, wealth.value?.provider),
  currency: effectiveCurrency.value,
}));
const panel = ref<InstanceType<typeof NavPreviewPanel>>();
const canPreview = computed(() => !isDemo && props.lookupFund && !isForeign.value && props.type === 'fund' &&
  currencyCode.value === 'CNY' && source.value?.chinaEnabled);
const lookup = computed(() => canPreview.value && source.value &&
  marketRoute(source.value, instrument.value, currencyCode.value).provider === 'eastmoney');
const hint = computed(() => {
  if (props.settled || source.value === undefined || error.value) return null;
  if (bank.value && (wealth.value?.pending || (wealth.value?.direct && !wealth.value?.provider))) return null;
  if (canPreview.value && /^\d{0,5}$/.test(instrument.value.symbol) && !instrument.value.exchange) {
    return { text: t('quotes.lookupHint'), suggestUnits: false };
  }
  return instrumentHint(instrument.value, currencyCode.value, source.value, props.hasUnits);
});
const suggestUnits = computed(() => hint.value?.suggestUnits ?? false);
defineExpose({
  suggestUnits, canPreview, wealthEnabled,
  directBank: computed(() => !!wealth.value?.direct),
  bankProvider: computed(() => wealth.value?.provider ?? null),
  bankPreviewId: computed(() => wealth.value?.previewId),
  rememberBankMapping: computed(() => wealth.value?.rememberBankMapping ?? false),
  wealthName: computed(() => wealth.value?.name),
  quote: computed(() => bank.value ? wealth.value?.quote :
    lookup.value && panel.value?.quote?.symbol === instrument.value.symbol ? panel.value?.quote : undefined),
  pending: computed(() => (isWealthType(props.type) && source.value === undefined) ||
    !!wealth.value?.pending || (!!lookup.value && !!panel.value?.pending)),
});
</script>

<template>
  <BankWealthFields
    v-if="isWealthType(type)"
    ref="wealth"
    v-model:sales-code="salesCode"
    v-model:symbol="symbol"
    v-model:registration="registration"
    :institution-id="institutionId"
    :currency="effectiveCurrency"
    :wealth-enabled="wealthEnabled"
    :bank-enabled="bankEnabled"
    :bank="distributor"
    :available="available"
    :existing="existing"
    @currency="emit('currency', $event)"
  />
  <div v-else class="form-grid instrument-fields" :class="{ 'form-grid-2': showExchange }">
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
  <NavPreviewPanel v-if="lookup" ref="panel" provider="eastmoney" :symbol="instrument.symbol" :exchange="instrument.exchange" />
  <div v-else-if="hint?.text" class="field-hint quote-hint" role="status">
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
