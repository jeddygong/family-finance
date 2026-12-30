<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { type FundPreview } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { previewFund } from '../../api/market';
import { useI18n } from '../../i18n';

const props = defineProps<{ symbol: string; exchange: string }>();
const { t } = useI18n();
const attempt = ref(0);
const result = ref<FundPreview>();
const quote = computed(() => result.value?.ok ? result.value : undefined);
defineExpose({ quote, pending: computed(() => !result.value) });

// A response can arrive after switching product, market, or code, or closing the dialog.
watch([() => props.symbol, () => props.exchange, attempt], ([symbol, exchange], _, onCleanup) => {
  result.value = undefined;
  let cancelled = false;
  const timer = window.setTimeout(async () => {
    try {
      const response = await previewFund(symbol, exchange);
      if (!cancelled) result.value = response;
    } catch (error) {
      if (!cancelled) result.value = {
        ok: false, error: error instanceof ApiError && error.status === 429 ? 'quota' : 'unavailable',
      };
    }
  }, 350);
  onCleanup(() => { cancelled = true; window.clearTimeout(timer); });
}, { immediate: true });
</script>

<template>
  <div class="fund-preview" role="status">
    <template v-if="quote">
      <strong>{{ quote.name }} <span class="mono">{{ quote.symbol }}</span></strong>
      <div class="row-wrap">
        <span>{{ t('quotes.nav') }} <b class="mono">{{ quote.unitPrice }}</b></span>
        <span>{{ t('quotes.navDate') }} <time class="mono">{{ quote.date }}</time></span>
      </div>
      <span class="field-hint">{{ t('market.provider.eastmoney') }} · {{ t('quotes.enterUnits') }}</span>
    </template>
    <div v-else-if="result && !result.ok" class="row-wrap">
      <span>{{ result.error === 'disabled' ? t('quotes.noSource') : t(`market.error.${result.error}`) }}</span>
      <el-button link type="primary" @click="attempt++">{{ t('quotes.retry') }}</el-button>
    </div>
    <span v-else>{{ t('quotes.lookingUp') }}</span>
  </div>
</template>

<style scoped>
.fund-preview {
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
.fund-preview b { color: var(--color-accent); font-size: 15px; }
</style>
