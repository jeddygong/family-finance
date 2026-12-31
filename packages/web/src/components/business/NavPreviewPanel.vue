<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { isChinaWealthRegCode, isChinaWealthShareCode, type BankProvider, type FundPreview } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { previewBankProduct, previewChinaWealthNav, previewFund } from '../../api/market';
import { useI18n } from '../../i18n';

const props = defineProps<{
  symbol: string;
  provider: 'eastmoney' | 'chinawealth' | 'banks';
  bank?: BankProvider | null;
  institutionId?: string;
  exchange?: string;
  registration?: string;
  currency?: 'CNY' | 'USD';
}>();
const { t } = useI18n();
const attempt = ref(0);
const result = ref<FundPreview>();
const identity = computed(() => props.provider === 'banks' ? props.institutionId ?? '' :
  props.provider === 'chinawealth' ? props.registration ?? '' : props.exchange ?? '');
const quote = computed(() => result.value?.ok ? result.value : undefined);
defineExpose({ quote, pending: computed(() => !result.value) });

// A response can arrive after switching product, market, or code, or closing the dialog.
watch([() => props.symbol, () => props.provider, identity, () => props.currency, attempt], ([symbol, provider, code, currency], _, onCleanup) => {
  if (provider === 'chinawealth' && (!isChinaWealthRegCode(code) || !isChinaWealthShareCode(symbol))) {
    result.value = { ok: false, error: 'invalid_symbol' };
    return;
  }
  result.value = undefined;
  const controller = new AbortController();
  const timer = window.setTimeout(async () => {
    try {
      if (provider === 'banks') {
        const product = await previewBankProduct(code, symbol, controller.signal);
        if (controller.signal.aborted) return;
        if (!product.ok) result.value = product;
        else if (product.salesCode !== symbol || product.bank !== props.bank) result.value = { ok: false, error: 'invalid_symbol' };
        else if (product.currency !== currency) result.value = { ok: false, error: 'currency' };
        else if (!product.date || !product.unitPrice) result.value = { ok: false, error: 'no_data' };
        else result.value = {
          ok: true, symbol, name: product.name, date: product.date, unitPrice: product.unitPrice, usdCnyRate: product.usdCnyRate,
        };
        return;
      }
      const response = provider === 'chinawealth'
        ? await previewChinaWealthNav(code, symbol, currency)
        : await previewFund(symbol, code);
      if (!controller.signal.aborted) result.value = response.ok && response.symbol !== symbol
        ? { ok: false, error: 'invalid_symbol' } : response;
    } catch (error) {
      if (!controller.signal.aborted) result.value = {
        ok: false, error: error instanceof ApiError && error.status === 429 ? 'quota' : 'unavailable',
      };
    }
  }, 350);
  onCleanup(() => { controller.abort(); window.clearTimeout(timer); });
}, { immediate: true });
</script>

<template>
  <div class="nav-preview" role="status">
    <template v-if="quote">
      <strong>{{ quote.name }} <span class="mono">{{ quote.symbol }}</span></strong>
      <div class="row-wrap">
        <span>{{ t('quotes.nav') }} <b class="mono">{{ quote.unitPrice }} {{ currency }}</b></span>
        <span>{{ t('quotes.navDate') }} <time class="mono">{{ quote.date }}</time></span>
      </div>
      <span v-if="currency === 'USD'" class="field-hint">{{ t('usd.navConversion') }}</span>
      <span class="field-hint">
        {{ t(`market.provider.${provider}`) }} · {{ t(provider !== 'eastmoney' ? 'wealth.enterUnits' : 'quotes.enterUnits') }}
      </span>
    </template>
    <div v-else-if="result && !result.ok" class="row-wrap">
      <span>{{ result.error === 'disabled' ? t('quotes.noSource') : t(`market.error.${result.error}`) }}</span>
      <el-button link type="primary" @click="attempt++">{{ t('quotes.retry') }}</el-button>
    </div>
    <span v-else>{{ t(provider !== 'eastmoney' ? 'wealth.lookingUp' : 'quotes.lookingUp') }}</span>
  </div>
</template>

<style scoped>
.nav-preview {
  display: grid;
  gap: 0.35rem;
  overflow-wrap: anywhere;
  margin: -0.3rem 0 1rem;
  padding: 0.75rem 0.9rem;
  background: var(--color-surface-low);
  border-radius: var(--radius-control);
  line-height: 1.55;
  font-size: 13px;
}
.nav-preview b { color: var(--color-accent); font-size: 15px; }
</style>
