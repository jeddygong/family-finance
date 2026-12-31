<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import { isUsdCnyRate, MESSAGES, type CurrencyCode } from '@family-finance/shared';
import { fetchFxRate } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';

const props = defineProps<{
  fromCurrency?: CurrencyCode;
  label?: string;
  past?: boolean;
  saved?: boolean;
  optional?: boolean;
  autoFetch?: boolean;
  nav?: { date: string; usdCnyRate?: string };
}>();
const rate = defineModel<string>({ required: true });
const { t } = useI18n();
const { currencyCode } = useMoney();
const from = computed<CurrencyCode>(() => props.fromCurrency ?? 'USD');
const to = currencyCode;
const loading = ref(false);
const failed = ref(false);
const referenceDate = ref('');
const original = props.saved ? rate.value : '';
const shouldAutoFetch = computed(() => !props.nav && (props.autoFetch || !props.optional));
let edits = 0;
let requestToken = 0;
function onEdit() {
  edits++;
  referenceDate.value = '';
  failed.value = false;
}
async function refresh(force = false) {
  if (from.value === to.value) return;
  if (loading.value && !force) return;
  const revision = edits;
  const token = ++requestToken;
  const target = from.value;
  loading.value = true;
  failed.value = false;
  try {
    const quote = await fetchFxRate(target);
    if (token !== requestToken || revision !== edits || from.value !== target) return;
    rate.value = quote.rate;
    referenceDate.value = quote.date;
  } catch {
    if (token === requestToken && revision === edits && from.value === target) failed.value = true;
  } finally {
    if (token === requestToken) loading.value = false;
  }
}
watch(from, (next, prev) => {
  if (next === prev) return;
  requestToken++;
  loading.value = false;
  edits = 0;
  referenceDate.value = '';
  failed.value = false;
  rate.value = '';
  if (shouldAutoFetch.value) void refresh(true);
});
// A published NAV is dated. Avoid an outstanding latest-rate response
// overwriting its rate or a rate the user has entered.
watch(() => props.nav, (nav, previous) => {
  if (!nav && !previous) return;
  requestToken++;
  loading.value = false;
  if (edits && !previous) return;
  edits = 0;
  referenceDate.value = '';
  failed.value = !!nav && !nav.usdCnyRate;
  rate.value = nav?.usdCnyRate ?? '';
  if (!nav && shouldAutoFetch.value) void refresh();
}, { immediate: true });
watch(() => props.optional, (next) => {
  if (!next && !props.nav && !rate.value) void refresh();
});
onMounted(() => {
  if (shouldAutoFetch.value && !rate.value) void refresh();
});
onBeforeUnmount(() => { edits++; requestToken++; });
const invalid = computed(() => !!rate.value && !isUsdCnyRate(rate.value));
const reusePurchaseHint = computed(() => props.optional && !props.autoFetch);
const status = computed(() => {
  if (loading.value) return t('usd.loading');
  if (failed.value) return t('usd.unavailable');
  if (referenceDate.value) return t('usd.reference', { date: referenceDate.value });
  if (props.nav && rate.value && props.nav.usdCnyRate === rate.value) return t('usd.navRate', { date: props.nav.date });
  if (original && rate.value === original) return t('usd.saved');
  return reusePurchaseHint.value && !rate.value ? t('usd.sameRate') : t('usd.manual');
});
</script>

<template>
  <el-form-item
    :label="nav ? t('usd.navRateLabel') : label || t(optional ? 'usd.valueRate' : 'usd.rate', { from, to })"
    :required="!optional"
    class="fx-rate"
    :error="invalid ? localizeMessage(MESSAGES.usdRateInvalid) : undefined"
  >
    <div class="rate-controls">
      <el-input
        v-model="rate"
        class="mono"
        inputmode="decimal"
        :placeholder="reusePurchaseHint ? t('usd.sameRate') : '0.000000'"
        @input="onEdit"
      >
        <template #prefix><span class="rate-prefix">1 {{ from }} =</span></template>
        <template #suffix>{{ to }}</template>
      </el-input>
      <el-button v-if="!nav" plain :loading="loading" :title="t('usd.refresh')" :aria-label="t('usd.refresh')" @click="refresh()">
        <RefreshCw v-if="!loading" :size="14" />
        <span>{{ t('usd.refresh') }}</span>
      </el-button>
    </div>
    <div v-if="!invalid" class="field-hint" role="status">
      {{ status }}<template v-if="!failed && !loading && !reusePurchaseHint"> · {{ t(past ? 'usd.pastHint' : 'usd.rateHint') }}</template>
    </div>
  </el-form-item>
</template>

<style scoped>
.fx-rate { container-type: inline-size; }
.rate-controls { display: flex; width: 100%; gap: 0.5rem; align-items: center; }
.rate-controls .el-input { min-width: 0; flex: 1; }
.rate-prefix { margin-right: 0.35rem; }
.rate-controls .el-button { padding-inline: 0.7rem; }
.rate-controls .el-button span { margin-left: 0.35rem; }
.field-hint { margin-top: 0.3rem; line-height: 1.5; overflow-wrap: anywhere; }
.fx-rate :deep(.el-form-item__error) { position: static; }
@container (max-width: 390px) {
  .rate-controls .el-button span { display: none; }
  .rate-controls .el-button { width: 36px; padding: 0; }
}
</style>
