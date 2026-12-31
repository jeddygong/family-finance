<script setup lang="ts">
import { computed, ref } from 'vue';
import { PlugZap, Search } from 'lucide-vue-next';
import type { MarketSettings } from '@family-finance/shared';
import AppDialog from '../../components/common/AppDialog.vue';
import BankProductPreview from '../../components/business/BankProductPreview.vue';
import { useI18n } from '../../i18n';
import type { ChinaProvider } from './marketSettings';
import { useChinaLookup } from './useChinaLookup';

const props = defineProps<{ provider: ChinaProvider; saved: MarketSettings }>();
const emit = defineEmits<{ close: []; activity: [] }>();
const { t } = useI18n();
const open = ref(true);
const codeInput = ref<{ focus: () => void }>();
const {
  bank, type, currency, code, normalized, shares, share, result, error, loading, submit, chooseShare, cancel,
} = useChinaLookup(props.provider, !!props.saved.cmbAvailable, () => emit('activity'));
const types = computed(() => (['fund', 'stock', 'etf'] as const).map(value => ({
  value, label: t(`market.lookup.${value}`),
})));
const example = computed(() => {
  if (props.provider === 'banks') return bank.value === 'cmb' ? '133064A' : '23GS8689';
  if (props.provider === 'chinawealth') return 'Z7001626000529';
  return { fund: '019662', stock: '600036', etf: '510300' }[type.value];
});
const isClose = computed(() => props.provider === 'eastmoney' && type.value !== 'fund');
const needsShare = computed(() => !!shares.value?.subShareCodes.length && !share.value);
const codeLabel = computed(() => t(props.provider === 'chinawealth' ? 'bankSales.registration' : 'bankForm.code'));

function onEnter(event: Event) {
  if ('isComposing' in event && event.isComposing) return;
  event.preventDefault();
  void submit();
}
</script>

<template>
  <AppDialog
    v-model="open" :title="t('market.test')" width="500px"
    class="responsive-dialog holding-dialog" align-center append-to-body
    @opened="codeInput?.focus()" @close="cancel" @closed="emit('close')"
  >
    <template #header>
      <div class="heading">
        <span class="icon"><PlugZap :size="20" aria-hidden="true" /></span>
        <div>
          <h3>{{ t('market.test') }}</h3>
          <span class="field-hint">{{ t(`market.provider.${provider}`) }}</span>
        </div>
      </div>
    </template>
    <el-form label-position="top" class="lookup" @submit.prevent="submit">
      <el-form-item v-if="provider === 'eastmoney'" :label="t('holdingCreate.typeLabel')">
        <el-segmented v-model="type" block :options="types" :aria-label="t('holdingCreate.typeLabel')" />
      </el-form-item>
      <el-form-item v-else-if="provider === 'banks'" :label="t('market.lookup.bank')">
        <el-select v-model="bank" :aria-label="t('market.lookup.bank')">
          <el-option value="cmb" :label="t('bankForm.cmb')" :disabled="!saved.cmbAvailable" />
          <el-option value="icbc" :label="t('bankForm.icbc')" />
        </el-select>
        <span v-if="!saved.cmbAvailable" class="field-hint">{{ t('market.cmbMissing') }}</span>
      </el-form-item>
      <el-form-item v-else :label="t('bankForm.currency')">
        <el-segmented v-model="currency" block :options="['CNY', 'USD']" :aria-label="t('bankForm.currency')" />
      </el-form-item>
      <el-form-item :label="codeLabel">
        <el-input
          ref="codeInput" v-model="code" class="mono" :aria-label="codeLabel" clearable
          :placeholder="t('market.lookup.example', { code: example })" :maxlength="64"
          :inputmode="provider === 'eastmoney' ? 'numeric' : 'text'"
          autocapitalize="characters" autocomplete="off" :spellcheck="false"
          @keydown.enter="onEnter"
        />
      </el-form-item>
      <template v-if="shares">
        <strong>{{ shares.name }}</strong>
        <el-form-item v-if="shares.subShareCodes.length" :label="t('wealth.share')">
          <el-select
            :model-value="share" :aria-label="t('wealth.share')" filterable
            :placeholder="t('wealth.choose')" @change="chooseShare"
          >
            <el-option v-for="value in shares.subShareCodes" :key="value" :value="value" :label="value" />
          </el-select>
          <span v-if="needsShare" class="field-hint">{{ t('market.lookup.selectShare') }}</span>
        </el-form-item>
        <span v-else role="status" class="field-hint">{{ t('market.lookup.noShares') }}</span>
      </template>
      <span v-if="error" role="alert" class="error">{{ t(error) }}</span>
      <template v-if="result?.kind === 'bank'">
        <BankProductPreview :product="result.product" />
        <span v-if="!result.product.unitPrice" class="field-hint">{{ t('market.lookup.noNav') }}</span>
      </template>
      <div v-if="result?.kind === 'quote'" role="status" class="quote">
        <div class="row-wrap">
          <strong v-if="result.name && !shares">{{ result.name }}</strong>
          <span class="mono">{{ result.symbol }}</span>
        </div>
        <div class="row-between">
          <span>{{ t(isClose ? 'market.lookup.closePrice' : 'quotes.nav') }}</span>
          <strong class="price mono">{{ result.unitPrice }} {{ result.currency }}</strong>
        </div>
        <div class="row-between">
          <span>{{ t(isClose ? 'market.lookup.date' : 'quotes.navDate') }}</span>
          <time class="mono" :datetime="result.date">{{ result.date }}</time>
        </div>
      </div>
      <span class="field-hint">{{ t(provider === 'chinawealth' ? 'market.lookup.shareHint' : 'market.testHint') }}</span>
    </el-form>
    <template #footer>
      <el-button @click="open = false">{{ t('market.lookup.close') }}</el-button>
      <el-button type="primary" :disabled="!normalized || needsShare" :loading="loading" @click="submit">
        <Search v-if="!loading" :size="15" class="search" aria-hidden="true" />
        {{ t(result ? 'market.lookup.again' : 'market.lookup.submit') }}
      </el-button>
    </template>
  </AppDialog>
</template>

<style scoped>
.heading { display: flex; gap: 0.75rem; align-items: center; }
.heading h3 { margin: 0 0 0.15rem; font-size: 16px; color: var(--color-ink); }
.icon {
  border-radius: var(--radius-control);
  background: var(--color-surface-low);
  color: var(--color-accent);
  display: grid;
  flex: 0 0 40px;
  height: 40px;
  place-items: center;
}
.lookup { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; padding-block: 0.5rem 0.9rem; overflow-wrap: anywhere; }
.el-form-item { margin: 0; }
.el-segmented { width: 100%; }
.error { color: var(--color-rose-deep); font-size: 13px; }
.quote { background: var(--color-surface-low); padding: 0.85rem 1rem; border-radius: var(--radius-control); display: grid; gap: 0.55rem; font-size: 13px; }
.quote .row-between { flex-wrap: wrap; gap: 0.2rem 1rem; }
.price { color: var(--color-accent); font-size: 16px; }
.search { margin-right: 5px; }
</style>
