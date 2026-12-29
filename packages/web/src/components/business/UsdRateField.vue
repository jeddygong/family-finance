<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import { isUsdCnyRate, MESSAGES } from '@family-finance/shared';
import { fetchUsdCnyRate } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { localizeMessage } from '../../i18n/domain';

const props = defineProps<{ past?: boolean; saved?: boolean; optional?: boolean }>();
const rate = defineModel<string>({ required: true });
const { t } = useI18n();
const loading = ref(false);
const failed = ref(false);
const referenceDate = ref('');
const original = props.saved ? rate.value : '';
let edits = 0;
function onEdit() {
  edits++;
  referenceDate.value = '';
  failed.value = false;
}
async function refresh() {
  if (loading.value) return;
  const revision = edits;
  loading.value = true;
  failed.value = false;
  try {
    const quote = await fetchUsdCnyRate();
    if (revision !== edits) return;
    rate.value = quote.rate;
    referenceDate.value = quote.date;
  } catch {
    if (revision === edits) failed.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(() => {
  if (!props.optional && !rate.value) void refresh();
});
onBeforeUnmount(() => { edits++; });
const invalid = computed(() => !!rate.value && !isUsdCnyRate(rate.value));
const status = computed(() => {
  if (loading.value) return t('usd.loading');
  if (failed.value) return t('usd.unavailable');
  if (referenceDate.value) return t('usd.reference', { date: referenceDate.value });
  if (original && rate.value === original) return t('usd.saved');
  return props.optional && !rate.value ? t('usd.sameRate') : t('usd.manual');
});
</script>

<template>
  <el-form-item
    :label="t(optional ? 'usd.valueRate' : 'usd.rate')"
    :required="!optional"
    class="fx-rate"
    :error="invalid ? localizeMessage(MESSAGES.usdRateInvalid) : undefined"
  >
    <div class="rate-controls">
      <el-input
        v-model="rate"
        class="mono"
        inputmode="decimal"
        :placeholder="optional ? t('usd.sameRate') : '0.000000'"
        @input="onEdit"
      >
        <template #prefix><span class="rate-prefix">1 USD =</span></template>
        <template #suffix>CNY</template>
      </el-input>
      <el-button plain :loading="loading" :title="t('usd.refresh')" :aria-label="t('usd.refresh')" @click="refresh">
        <RefreshCw v-if="!loading" :size="14" />
        <span>{{ t('usd.refresh') }}</span>
      </el-button>
    </div>
    <div v-if="!invalid" class="field-hint" role="status">
      {{ status }}<template v-if="!failed && !loading && !optional"> · {{ t(past ? 'usd.pastHint' : 'usd.rateHint') }}</template>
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
