<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import {
  centsToDecimalString,
  investmentCashDelta,
  type CurrencyCode,
  type HoldingEventType,
} from '@family-finance/shared';
import { fetchAccount } from '../../api/accounts';
import type { EnrichedHoldingEvent } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import InvestmentAccountField from './InvestmentAccountField.vue';
import UsdAmountField from './UsdAmountField.vue';
import {
  fundingPayload, fundingPreview, initialFundingMode, purchaseBalance, type HoldingAccount,
} from '../../views/holdings/investmentForm';

const props = defineProps<{
  type: HoldingEventType;
  amount: string;
  usdCnyRate?: string;
  inputCurrency?: CurrencyCode;
  date: string;
  ownerUserId: string;
  ownerName: string;
  holding?: HoldingAccount;
  editing?: EnrichedHoldingEvent | null;
}>();

const { t } = useI18n();
const { amountInputMode, amountPlaceholder, currencyCode, currencySymbol, formatMoney, formatSignedProfit } = useMoney();
const mode = ref(initialFundingMode(props.type, props.editing));
const entryCurrency = computed<CurrencyCode>(() =>
  props.inputCurrency ?? (props.usdCnyRate !== undefined ? 'USD' : currencyCode.value),
);
const originalFee = props.editing?.usdFeeCents ?? props.editing?.feeCents;
const fee = ref(originalFee ? centsToDecimalString(originalFee, entryCurrency.value) : '');
const feeDrafts = new Map<CurrencyCode, string>();
watch(entryCurrency, (next, prev) => {
  if (next === prev) return;
  feeDrafts.set(prev, fee.value);
  fee.value = feeDrafts.get(next) ?? '';
});
const initial = computed(() => props.type === 'buy_initial');
const newHolding = computed(() => initial.value && !props.editing);
const buying = computed(() => initial.value || props.type === 'buy_more');
const reinvest = computed(() => mode.value === 'reinvest');
const choices = computed(() => [
  ...(initial.value ? [{ label: t('investment.existing'), value: 'historical' }] : []),
  {
    label: initial.value ? t('investment.purchase')
      : props.type === 'dividend' ? t('investment.dividend') : t('investment.link'),
    value: 'account',
  },
  ...(props.type === 'dividend' ? [{ label: t('investment.reinvest'), value: 'reinvest' }] : []),
  ...(!initial.value ? [{ label: t('investment.backfill'), value: 'historical' }] : []),
]);

// Keep the payment choice separate so toggling back from a backfill cannot
// turn an optional association into a real debit.
const picker = ref<InstanceType<typeof InvestmentAccountField>>();
const cashChoice = defineModel<string | null>('cashChoice', { default: null });
const defaultAccountId = ref<string | null>(null);
const choice = computed({
  get: () => mode.value === 'account' ? cashChoice.value : defaultAccountId.value,
  set: value => {
    if (mode.value === 'account') cashChoice.value = value;
    else defaultAccountId.value = value;
  },
});
watch(() => props.ownerUserId, () => {
  cashChoice.value = null;
  defaultAccountId.value = null;
});

const preview = computed(() =>
  fundingPreview(props.type, props.amount, fee.value, currencyCode.value, props.usdCnyRate, entryCurrency.value),
);
const feeError = computed(() => localizeMessage(preview.value.feeError));
const payload = computed(() => fundingPayload(
  mode.value, picker.value?.accountId ?? null, fee.value, newHolding.value ? defaultAccountId.value : null,
));

// Only actual purchases need the account history. Never reuse a late response after switching accounts.
const paymentId = computed(() => buying.value && mode.value === 'account' && picker.value?.canSave
  ? picker.value.accountId : null);
const detail = shallowRef<Awaited<ReturnType<typeof fetchAccount>>>();
const loadFailed = ref(false);
const retry = ref(0);
watch([paymentId, retry], async ([id], _, onCleanup) => {
  detail.value = undefined;
  loadFailed.value = false;
  if (!id) return;
  let stale = false;
  onCleanup(() => { stale = true; });
  try {
    const result = await fetchAccount(id);
    if (!stale) detail.value = result;
  } catch {
    if (!stale) loadFailed.value = true;
  }
}, { immediate: true });

const balance = computed(() => detail.value && detail.value.account.id === paymentId.value && preview.value.cents != null
  ? purchaseBalance(detail.value, props.date, preview.value.cents, currencyCode.value, props.editing)
  : null);
const acknowledged = ref(false);
watch([paymentId, () => props.date, balance], () => { acknowledged.value = false; });
const canSave = computed(() => {
  if (feeError.value) return false;
  if (mode.value !== 'account') return !newHolding.value || !!picker.value?.canSave;
  if (!picker.value?.canSave) return false;
  if (!buying.value) return true;
  if (!detail.value || detail.value.account.id !== paymentId.value) return false;
  return !balance.value?.insufficient || acknowledged.value;
});

function backfillPurchase() {
  if (newHolding.value && paymentId.value) defaultAccountId.value = paymentId.value;
  mode.value = 'historical';
}

defineExpose({ canSave, payload, reinvest });
</script>

<template>
  <div class="investment-funding">
    <el-form-item :label="t('investment.method')">
      <el-segmented v-model="mode" :options="choices" :aria-label="t('investment.method')" block />
      <span v-if="mode !== 'account'" class="field-hint">
        {{ t(reinvest ? 'investment.reinvestHint' : newHolding ? 'investment.existingHint' : 'investment.backfillHint') }}
      </span>
    </el-form-item>

    <div :class="{ 'funding-grid': usdCnyRate === undefined }">
      <InvestmentAccountField
        v-if="mode === 'account' || newHolding"
        ref="picker"
        v-model="choice"
        :purpose="mode === 'historical' ? 'default' : buying ? 'payment' : 'deposit'"
        :owner-user-id="ownerUserId"
        :owner-name="ownerName"
        :date="date"
        :holding="editing ? undefined : holding"
        :new-holding="newHolding"
        @backfill="backfillPurchase"
      />
      <UsdAmountField
        v-if="usdCnyRate !== undefined"
        v-model="fee"
        :currency="entryCurrency"
        :rate="usdCnyRate"
        :label="t('investment.fee', { currency: entryCurrency })"
        :error="feeError || undefined"
      />
      <el-form-item v-else :label="t('investment.fee')" :error="feeError || undefined">
        <el-input v-model="fee" :inputmode="amountInputMode" :placeholder="amountPlaceholder" class="mono">
          <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
        </el-input>
      </el-form-item>
    </div>

    <div v-if="mode !== 'historical' || editing?.accountId" class="settlement stack-xs" aria-live="polite">
      <div v-if="editing?.accountId" class="row-between field-hint">
        <span>{{ t('investment.previous') }} · {{ demoAwareLabel(editing.accountName) }}</span>
        <span class="mono">{{ formatSignedProfit(investmentCashDelta(editing)) }}</span>
      </div>
      <span v-if="editing?.accountId && editing.accountId !== payload.accountId" class="field-hint">
        {{ t('investment.unlink') }}
      </span>
      <div v-if="paymentId && loadFailed" class="row-between field-error-text" role="alert">
        {{ t('investment.balanceFailed') }}
        <el-button link type="primary" @click="retry++">{{ t('accounts.retry') }}</el-button>
      </div>
      <span v-else-if="paymentId && !detail" class="field-hint">{{ t('common.loading') }}</span>
      <div v-if="balance" class="row-between">
        <span>{{ t('accounts.before') }}</span>
        <span class="mono">{{ formatMoney(balance.beforeCents) }}</span>
      </div>
      <div v-if="mode !== 'historical'" class="row-between">
        <span>{{ t(reinvest ? 'investment.netReinvested' : buying ? 'investment.paid' : 'investment.received') }}</span>
        <strong class="mono">{{ preview.cents == null ? '—' : formatMoney(preview.cents) }}</strong>
      </div>
      <template v-if="balance">
        <div class="row-between">
          <span>{{ t('accounts.after') }}</span>
          <strong class="mono" :class="{ negative: balance.afterCents < 0 }">{{ formatMoney(balance.afterCents) }}</strong>
        </div>
        <div v-if="date !== detail?.today || balance.currentCents !== balance.afterCents" class="row-between">
          <span>{{ t('investment.projectedToday') }}</span>
          <strong class="mono" :class="{ negative: balance.currentCents < 0 }">{{ formatMoney(balance.currentCents) }}</strong>
        </div>
      </template>
    </div>

    <div v-if="balance?.insufficient" class="alert alert-warning overdraft">
      <span role="alert">{{ t(balance.afterCents < 0 ? 'investment.insufficient' : 'investment.insufficientToday') }}</span>
      <el-button link type="primary" @click="backfillPurchase">
        {{ t(newHolding ? 'investment.keepAsDefault' : initial ? 'investment.switchToExisting' : 'investment.switchToBackfill') }}
      </el-button>
      <el-checkbox v-model="acknowledged">{{ t('investment.allowNegative') }}</el-checkbox>
    </div>
  </div>
</template>

<style scoped>
.investment-funding {
  container-type: inline-size;
  overflow-wrap: anywhere;
}

.investment-funding :deep(.el-segmented) { width: 100%; }
.investment-funding :deep(.el-segmented__item) { min-width: 0; }
.investment-funding :deep(.el-segmented__item-label) { white-space: normal; text-align: center; line-height: 1.35; }
.investment-funding :deep(.el-form-item__error) { position: static; }
.el-form-item .field-hint { line-height: 1.5; margin-top: 0.35rem; }
.settlement {
  margin-bottom: 1rem;
  padding: 0.65rem 0.85rem;
  border-radius: var(--radius-control);
  background: var(--color-surface-low);
  color: var(--color-ink);
  font-size: 13px;
}
.settlement .row-between { flex-wrap: wrap; }
.settlement strong { color: var(--color-accent); font-size: 15px; }
.settlement .negative { color: var(--el-color-danger); }
.overdraft { flex-direction: column; gap: 0.4rem; margin-bottom: 1rem; }
.overdraft .el-button, .overdraft :deep(.el-checkbox__label) { white-space: normal; line-height: 1.45; text-align: start; }
.overdraft .el-checkbox { height: auto; min-height: 2rem; }
@container (min-width: 385px) {
  .funding-grid:has(> :nth-child(2)) {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
    gap: 1rem;
  }
}
@container (max-width: 350px) {
  .investment-funding :deep(.el-segmented__item) { padding: 0 0.25rem; font-size: 12px; }
}
</style>
