<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { centsToDecimalString, investmentCashDelta, type HoldingEventType } from '@family-finance/shared';
import type { EnrichedHoldingEvent } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import InvestmentAccountField from './InvestmentAccountField.vue';
import UsdAmountField from './UsdAmountField.vue';
import {
  fundingPayload, fundingPreview, initialFundingMode, type HoldingAccount,
} from '../../views/holdings/investmentForm';

const props = defineProps<{
  type: HoldingEventType;
  amount: string;
  usdCnyRate?: string;
  date: string;
  ownerUserId: string;
  ownerName: string;
  holding?: HoldingAccount;
  editing?: EnrichedHoldingEvent | null;
}>();

const { t } = useI18n();
const { amountInputMode, amountPlaceholder, currencyCode, currencySymbol, formatMoney, formatSignedProfit } = useMoney();
const mode = ref(initialFundingMode(props.editing));
const originalFee = props.editing?.usdFeeCents ?? props.editing?.feeCents;
const fee = ref(originalFee ? centsToDecimalString(originalFee, currencyCode.value) : '');
let alternateFee = '';
watch(() => props.usdCnyRate !== undefined, () => {
  [fee.value, alternateFee] = [alternateFee, fee.value];
});
const initial = computed(() => props.type === 'buy_initial');
const newHolding = computed(() => initial.value && !props.editing);
const buying = computed(() => initial.value || props.type === 'buy_more');
const reinvest = computed(() => mode.value === 'reinvest');
const choices = computed(() => [
  {
    label: initial.value ? t('investment.purchase')
      : props.type === 'dividend' ? t('investment.dividend') : t('investment.link'),
    value: 'account',
  },
  ...(props.type === 'dividend' ? [{ label: t('investment.reinvest'), value: 'reinvest' }] : []),
  { label: initial.value ? t('investment.existing') : t('investment.backfill'), value: 'historical' },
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

const preview = computed(() => fundingPreview(props.type, props.amount, fee.value, currencyCode.value, props.usdCnyRate));
const feeError = computed(() => localizeMessage(preview.value.feeError));
const canSave = computed(() => !feeError.value && (mode.value !== 'account' || !!picker.value?.canSave));
const payload = computed(() => fundingPayload(
  mode.value, picker.value?.accountId ?? null, fee.value, newHolding.value ? defaultAccountId.value : null,
));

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
        @backfill="mode = 'historical'"
      />
      <UsdAmountField
        v-if="usdCnyRate !== undefined"
        v-model="fee"
        :rate="usdCnyRate"
        :label="t('investment.fee', { currency: 'USD' })"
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
      <div v-if="mode !== 'historical'" class="row-between">
        <span>{{ t(reinvest ? 'investment.netReinvested' : buying ? 'investment.paid' : 'investment.received') }}</span>
        <strong class="mono">{{ preview.cents == null ? '—' : formatMoney(preview.cents) }}</strong>
      </div>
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
