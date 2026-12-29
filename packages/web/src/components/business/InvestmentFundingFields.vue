<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  centsToDecimalString, investmentCashDelta, type AccountOption, type HoldingEventType,
} from '@family-finance/shared';
import { fetchAccountOptions } from '../../api/accounts';
import type { EnrichedHoldingEvent } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, localizeMessage } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useMoney } from '../../i18n/money';
import {
  cashAccounts, fundingPayload, fundingPreview, initialFundingMode,
} from '../../views/holdings/investmentForm';

const props = defineProps<{
  type: HoldingEventType;
  amount: string;
  date: string;
  ownerUserId: string;
  ownerName: string;
  editing?: EnrichedHoldingEvent | null;
}>();

const { t } = useI18n();
const auth = useAuthStore();
const canLink = computed(() => auth.isAdmin || auth.user?.id === props.ownerUserId);
const { amountInputMode, amountPlaceholder, currencyCode, currencySymbol, formatMoney, formatSignedProfit } = useMoney();
const mode = ref(initialFundingMode(props.editing));
const accountId = ref(props.editing?.accountId ?? null);
const fee = ref(props.editing?.feeCents ? centsToDecimalString(props.editing.feeCents, currencyCode.value) : '');
const initial = computed(() => props.type === 'buy_initial');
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

const accounts = ref<AccountOption[]>([]);
const loading = ref(false);
const failed = ref(false);
const options = computed(() => cashAccounts(accounts.value, props.ownerUserId));
const selected = computed(() => options.value.find(item => item.id === accountId.value));
const hint = computed(() => {
  if (selected.value && props.date < selected.value.openedOn) {
    return t('accounts.availableFrom', { date: selected.value.openedOn });
  }
  if (accountId.value && !selected.value) return t('accounts.unavailable');
  if (options.value.length && options.value.every(item => item.openedOn > props.date)) {
    return t('investment.tooEarly', { date: options.value.map(item => item.openedOn).sort()[0]! });
  }
  return '';
});

async function load() {
  if (loading.value) return;
  loading.value = true;
  failed.value = false;
  try {
    accounts.value = (await fetchAccountOptions()).items;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

watch([mode, canLink], ([value, allowed]) => {
  if (allowed && value === 'account' && !accounts.value.length) void load();
}, { immediate: true });
watch(() => props.ownerUserId, () => { accountId.value = null; });

const preview = computed(() => fundingPreview(props.type, props.amount, fee.value, currencyCode.value));
const feeError = computed(() => localizeMessage(preview.value.feeError));
const canSave = computed(() => !feeError.value && (mode.value !== 'account'
  || (canLink.value && !loading.value && !failed.value && !!selected.value && !hint.value)));
const payload = computed(() => fundingPayload(mode.value, accountId.value, fee.value));

defineExpose({ canSave, payload, reinvest });
</script>

<template>
  <div class="investment-funding">
    <el-form-item :label="t('investment.method')">
      <el-segmented v-model="mode" :options="choices" :aria-label="t('investment.method')" block />
      <span v-if="mode !== 'account'" class="field-hint">
        {{ t(reinvest ? 'investment.reinvestHint' : 'investment.backfillHint') }}
      </span>
    </el-form-item>

    <div class="funding-grid">
      <el-form-item
        v-if="mode === 'account'"
        :label="t(buying ? 'investment.paidFrom' : 'investment.receiveIn')"
        required
      >
        <span v-if="!canLink" class="field-hint">{{ t('investment.ownerOnly') }}</span>
        <span v-else-if="loading" class="field-hint">{{ t('common.loading') }}</span>
        <template v-else-if="failed || !options.length">
          <span v-if="failed" class="field-error-text">{{ t('common.loadFailed') }}</span>
          <span v-else class="field-hint">
            {{ t('investment.noAccount', { owner: demoAwareLabel(ownerName) }) }}
            <RouterLink to="/accounts" target="_blank" rel="noopener" class="account-link">
              {{ t('nav.accounts') }} ↗
            </RouterLink>
          </span>
          <el-button link type="primary" @click="load">{{ t('accounts.retry') }}</el-button>
        </template>
        <template v-else>
          <el-select v-model="accountId" :placeholder="t('accounts.choose')">
            <el-option
              v-if="accountId && !selected"
              :value="accountId"
              :label="t('accounts.unavailable')"
              disabled
            />
            <el-option
              v-for="item in options"
              :key="item.id"
              :value="item.id"
              :label="demoAwareLabel(item.name)"
              :disabled="date < item.openedOn"
            >
              {{ demoAwareLabel(item.name) }}
              <template v-if="date < item.openedOn"> · {{ item.openedOn }}</template>
            </el-option>
          </el-select>
          <span v-if="hint" class="field-error-text">{{ hint }}</span>
        </template>
      </el-form-item>
      <el-form-item :label="t('investment.fee')" :error="feeError || undefined">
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
      <span v-if="editing?.accountId && (mode !== 'account' || editing.accountId !== accountId)" class="field-hint">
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
.el-form-item .field-hint,
.field-error-text { line-height: 1.5; margin-top: 0.35rem; }
.account-link { color: var(--color-accent); }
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
