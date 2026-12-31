<script setup lang="ts">
import AppDialog from '../../components/common/AppDialog.vue';
import { computed, onMounted, ref, shallowRef } from 'vue';
import {
  centsToDecimalString,
  dailyGainBasis,
  dailyGainPlan,
  MESSAGES,
  resolveHoldingCurrency,
  type CurrencyCode,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { fetchHoldingDetail, setDailyGain, type EnrichedHolding, type HoldingDetailResponse } from '../../api/holdings';
import UsdRateField from '../../components/business/UsdRateField.vue';
import AmountText from '../../components/common/AmountText.vue';
import { useI18n } from '../../i18n';
import { demoAwareLabel, localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useUiStore } from '../../stores/ui';

const props = defineProps<{ holding: EnrichedHolding }>();
const emit = defineEmits<{ close: []; saved: []; value: [] }>();
const ui = useUiStore();
const { t } = useI18n();
const {
  currencyCode,
  formatMoney,
  formatCurrency,
  amountInputModeFor,
  amountPlaceholderFor,
} = useMoney();
const detail = shallowRef<HoldingDetailResponse>();
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const conflict = ref(false);
const gain = ref('');
const previousValue = ref('');
const previousRate = ref('');
const rate = ref('');
const holdingCurrency = computed<CurrencyCode>(() =>
  resolveHoldingCurrency(detail.value?.holding ?? props.holding, currencyCode.value),
);
const isForeign = computed(() => holdingCurrency.value !== currencyCode.value);
const unit = computed<CurrencyCode>(() => isForeign.value ? holdingCurrency.value : currencyCode.value);
const basis = computed(() => detail.value && dailyGainBasis(
  detail.value.events.map(e => ({ ...e, deletedAt: null })),
  detail.value.today,
  currencyCode.value,
  holdingCurrency.value,
));
const input = computed(() => ({
  gain: gain.value,
  previousValue: basis.value?.hasClose ? undefined : previousValue.value,
  previousRate: isForeign.value && !basis.value?.hasClose ? previousRate.value : undefined,
  usdCnyRate: isForeign.value ? rate.value : undefined,
}));
const preview = computed(() =>
  basis.value && dailyGainPlan(basis.value, input.value, currencyCode.value, holdingCurrency.value),
);
const validation = computed(() => {
  const reason = preview.value?.error;
  if (!reason || !gain.value.trim()) return '';
  if (reason === 'gain') return t('positions.invalidGain');
  if (reason === 'previous') return t('positions.invalidPrevious');
  if (reason === 'range') return t('positions.range');
  return localizeMessage(MESSAGES.usdRateInvalid);
});

async function load() {
  loading.value = true;
  conflict.value = false;
  error.value = '';
  detail.value = undefined;
  previousRate.value = previousValue.value = rate.value = gain.value = '';
  try {
    const result = await fetchHoldingDetail(props.holding.id);
    detail.value = result;
    const { summary } = result;
    // A return since the last trading or disclosure day may span a weekend.
    // Manual input always compares against yesterday's actual closing value.
    if (summary.dailyGainCents != null && basis.value?.hasClose) {
      const cents = isForeign.value && summary.usdMarketCents != null && basis.value.previousUsdCents != null
        ? summary.usdMarketCents + basis.value.usdCash - basis.value.previousUsdCents
        : summary.dailyGainCents;
      gain.value = centsToDecimalString(cents, unit.value);
      rate.value = summary.lastUsdCnyRate ?? '';
    }
  } catch {
    error.value = t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (saving.value || !detail.value || conflict.value || !preview.value || preview.value.error) return;
  saving.value = true;
  error.value = '';
  try {
    const { holding, today } = detail.value;
    await setDailyGain(holding.id, { ...input.value, today, version: holding.version });
    ui.showToast(MESSAGES.savedToast, 'success');
    emit('saved');
    emit('close');
  } catch (err) {
    conflict.value = err instanceof ApiError && err.status === 409;
    error.value = conflict.value ? t('positions.conflict')
      : err instanceof ApiError ? localizeMessage(err.message) : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}
onMounted(load);
</script>

<template>
  <AppDialog
    :busy="saving"
    :model-value="true" :title="t('positions.update')" width="460px" align-center class="responsive-dialog"
    :close-on-click-modal="false" @close="emit('close')"
  >
    <div class="stack-md">
      <div class="row-between">
        <div class="row-wrap">
          <strong>{{ demoAwareLabel(holding.name) }}</strong>
          <el-tag v-if="isForeign" size="small" type="success" effect="plain" round class="mono">
            {{ holdingCurrency }}
          </el-tag>
        </div>
        <span class="mono">{{ detail?.today }}</span>
      </div>
      <el-skeleton v-if="loading" :rows="3" animated />
      <template v-else-if="basis && detail">
        <el-alert v-if="basis.closed || !detail.holding.canEdit" type="info" :closable="false" :title="t('positions.unavailable')" />
        <el-alert v-else-if="basis.firstDay" type="info" :closable="false" :title="t('positions.firstDay')" />
        <el-alert v-else-if="basis.missingForeignCash" type="info" :closable="false" :title="t('usd.mixedFlows')" />
        <el-form v-else label-position="top" @submit.prevent="save">
          <div v-if="basis.hasClose" class="row-between reference">
            <span>{{ t('positions.previous', { date: basis.yesterday }) }}</span>
            <strong class="mono">{{ isForeign ? formatCurrency(basis.previousUsdCents!, holdingCurrency) : formatMoney(basis.previousCents!) }}</strong>
          </div>
          <template v-else>
            <p class="field-hint reference">{{ t('positions.missing') }}</p>
            <el-form-item required :label="t('positions.previous', { date: basis.yesterday }) + ' (' + unit + ')'">
              <el-input v-model="previousValue" :inputmode="amountInputModeFor(unit)" :placeholder="amountPlaceholderFor(unit)" />
            </el-form-item>
            <el-form-item v-if="isForeign" required :label="t('positions.previousRate', { from: holdingCurrency, to: currencyCode })">
              <el-input v-model="previousRate" inputmode="decimal" placeholder="0.000000" />
            </el-form-item>
          </template>
          <el-form-item required :label="t('performance.daily') + ' (' + unit + ')'">
            <el-input v-model="gain" :placeholder="t('positions.placeholder')" class="mono" />
            <span class="field-hint">{{ t('positions.signed') }}</span>
          </el-form-item>
          <UsdRateField v-if="isForeign" v-model="rate" :from-currency="holdingCurrency" :saved="!!rate" />
          <p v-if="validation" class="field-error-text" role="alert">{{ validation }}</p>
          <div v-if="preview && !preview.error && preview.marketCents != null" class="reference stack-xs" aria-live="polite">
            <div class="row-between">
              <span>{{ t('positions.projected') }}</span>
              <strong class="mono">{{ formatMoney(preview.marketCents) }}</strong>
            </div>
            <div class="row-between">
              <span>{{ t('performance.daily') }}</span>
              <AmountText mode="holding-gain" :cents="preview.dailyGainCents" />
            </div>
          </div>
          <p class="field-hint">{{ t('positions.impact') }}</p>
        </el-form>
      </template>
      <el-alert v-if="error" :title="error" type="error" :closable="false" />
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="emit('close')">{{ t('common.cancel') }}</el-button>
      <el-button v-if="conflict || (!detail && error)" type="primary" @click="load">{{ t('positions.reload') }}</el-button>
      <el-button v-else-if="(basis?.firstDay || basis?.missingForeignCash) && detail?.holding.canEdit && !basis.closed" type="primary" @click="emit('value')">
        {{ t('positions.valuation') }}
      </el-button>
      <el-button v-else type="primary" :disabled="!detail?.holding.canEdit || preview?.marketCents == null" :loading="saving" @click="save">
        {{ t('common.save') }}
      </el-button>
    </template>
  </AppDialog>
</template>

<style scoped>
.reference {
  background: var(--color-surface-low);
  border-radius: var(--radius-md);
  padding: 0.7rem 0.85rem;
  margin-bottom: 0.95rem;
  font-size: 13px;
}
.row-between { flex-wrap: wrap; gap: 0.5rem; overflow-wrap: anywhere; }
.el-form-item .field-hint { margin-top: 0.35rem; line-height: 1.5; }
</style>
