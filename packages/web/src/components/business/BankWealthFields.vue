<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { isBankSalesCode, type BankProvider, type CurrencyCode } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useBankProduct, type SavedBankLink } from '../../views/holdings/useBankProduct';
import BankProductPreview from './BankProductPreview.vue';
import ChinaWealthFields from './ChinaWealthFields.vue';

const props = defineProps<{
  institutionId: string;
  currency: CurrencyCode;
  existing?: SavedBankLink;
  bank?: BankProvider;
  bankEnabled: boolean;
  available: boolean;
  wealthEnabled: boolean;
}>();
const emit = defineEmits<{ currency: [value: 'USD' | 'CNY'] }>();
const salesCode = defineModel<string>('salesCode', { required: true });
const registration = defineModel<string>('registration', { required: true });
const symbol = defineModel<string>('symbol', { required: true });
const { t } = useI18n();
const manual = ref<InstanceType<typeof ChinaWealthFields>>();
const {
  direct, required, invalid, product, displayProduct, previewId, provider, issue, currencyConflict,
  loading, refreshingShares, pending, quote, lookup, useManual,
} = useBankProduct({
  get institutionId() { return props.institutionId; },
  get salesCode() { return salesCode.value; },
  get currency() { return props.currency; },
  get existing() { return props.existing; },
  get available() { return props.available; },
  get bank() { return props.bank; },
});
const touched = ref(false);
const codeError = computed(() => invalid.value ? t('bankSales.invalid') :
  touched.value && required.value && !salesCode.value ? t('bankForm.required') : '');
const canMoveCode = computed(() => !registration.value && !salesCode.value && isBankSalesCode(symbol.value.trim().toUpperCase()));
function moveCode() {
  salesCode.value = symbol.value.trim().toUpperCase();
  symbol.value = '';
}
watch(() => props.institutionId, (_, before) => {
  // A distributor's code must not be sent automatically to a different bank.
  if (before) {
    salesCode.value = '';
    registration.value = '';
    symbol.value = '';
    touched.value = false;
  }
});
watch(salesCode, (next, previous) => {
  if (previous && next !== previous && props.bank && registration.value) {
    // A failed lookup for a new code must not reconnect an old share class.
    registration.value = '';
    symbol.value = '';
  }
});
watch(product, value => {
  if (value && !props.existing) emit('currency', value.currency);
});
const bankMode = computed(() => direct.value || !!provider.value);
const hasSavedFields = computed(() => {
  const displayed = displayProduct.value;
  const live = product.value;
  if (!displayed || displayed === live) return false;
  if (!live || displayed.subShareCodes.length > live.subShareCodes.length) return true;
  return (['date', 'prodRegCode', 'issuer', 'risk', 'style', 'subShareCode'] as const)
    .some(key => displayed[key] && displayed[key] !== live[key]);
});
defineExpose({
  provider,
  previewId,
  direct,
  rememberBankMapping: computed(() => !bankMode.value && !!manual.value?.rememberBankMapping),
  pending: computed(() => pending.value || (!bankMode.value && !!manual.value?.pending)),
  name: computed(() => bankMode.value ? product.value?.name : manual.value?.name),
  quote: computed(() => bankMode.value ? quote.value : manual.value?.quote),
});
</script>

<template>
  <div class="bank-fields">
    <el-form-item :label="t(required ? 'bankForm.code' : 'bankSales.label')" :required="required" :error="codeError">
      <el-input
        :model-value="salesCode"
        clearable
        class="mono"
        maxlength="32"
        :placeholder="t('bankSales.placeholder')"
        @blur="touched = true"
        @update:model-value="salesCode = $event.trim().toUpperCase()"
        @keydown.enter.stop.prevent="available && salesCode && !invalid && !loading && !refreshingShares && lookup()"
      />
      <el-button v-if="canMoveCode" class="move-code" link type="primary" @click="moveCode">
        {{ t('bankSales.move') }}
      </el-button>
    </el-form-item>
    <template v-if="bankMode">
      <BankProductPreview v-if="displayProduct" :product="displayProduct" />
      <div class="field-hint bank-feedback" role="status">
        <span v-if="hasSavedFields">{{ t('bankForm.savedFields') }}</span>
        <span v-if="currencyConflict && product" class="mismatch">
          {{ t('bankForm.currencyConflict', { reported: product.currency, saved: currency }) }}
        </span>
        <span v-else-if="loading">{{ t('bankForm.searching') }}</span>
        <template v-else-if="issue">
          <span>{{ issue === 'disabled' ? t('quotes.noSource') : t(`market.error.${issue}`) }}</span>
          <span v-if="provider">{{ t('bankForm.unchanged') }}</span>
          <el-button link type="primary" @click="lookup">{{ t('quotes.retry') }}</el-button>
        </template>
        <span v-else-if="!available">{{ t('bankForm.unchanged') }}</span>
        <template v-else-if="product?.shareLookupFailed">
          <span>{{ t('bankForm.registryFailed') }}</span>
          <el-button link type="primary" :loading="refreshingShares" @click="lookup">{{ t('bankForm.retryShares') }}</el-button>
        </template>
        <span v-else-if="product?.prodRegCode && !product.subShareCodes.length && !wealthEnabled">{{ t('bankForm.registry') }}</span>
        <span v-else-if="!product && !invalid">{{ t('bankForm.lookupHint') }}</span>
        <el-button link type="primary" @click="useManual">
          {{ t(wealthEnabled ? 'bankForm.otherSource' : 'bankForm.manual') }}
        </el-button>
      </div>
    </template>
    <template v-else>
      <div v-if="bankEnabled" class="field-hint bank-feedback">
        <span v-if="!bank">{{ t('bankForm.otherBank') }}</span>
        <span v-else-if="!available">{{ t('bankForm.unavailable') }}</span>
        <el-button v-else link type="primary" :disabled="!salesCode || invalid" @click="lookup">
          {{ t('bankForm.lookup') }}
        </el-button>
      </div>
      <ChinaWealthFields
        v-if="wealthEnabled || registration || symbol"
        ref="manual"
        v-model:sales-code="salesCode"
        v-model:symbol="symbol"
        v-model:registration="registration"
        :institution-id="institutionId"
        :currency="currency === 'USD' ? 'USD' : 'CNY'"
        :enabled="wealthEnabled"
      />
    </template>
  </div>
</template>

<style scoped>
.bank-fields { overflow-wrap: anywhere; min-width: 0; }
.bank-fields :deep(.el-form-item__error) { position: static; }
.move-code { margin-top: 0.25rem; }
.bank-feedback { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem 0.8rem; margin: -0.35rem 0 1rem; }
.bank-preview + .bank-feedback { margin-top: 0; }
.bank-fields .el-button { white-space: normal; text-align: start; height: auto; line-height: 1.55; margin-left: 0; }
.mismatch { color: var(--el-color-danger); }
</style>
