<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AccountOption } from '@family-finance/shared';
import { fetchAccountOptions } from '../../api/accounts';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import {
  cashAccounts, fundingAccountId, openingAfterDate, type HoldingAccount,
} from '../../views/holdings/investmentForm';

const props = defineProps<{
  purpose: 'payment' | 'deposit' | 'default';
  ownerUserId: string;
  ownerName?: string;
  date?: string;
  holding?: HoldingAccount;
  newHolding?: boolean;
}>();
const choice = defineModel<string | null>({ required: true });
const emit = defineEmits<{ backfill: [] }>();
const { t } = useI18n();
const auth = useAuthStore();
const isDefault = computed(() => props.purpose === 'default');
const optional = computed(() => isDefault.value && !props.newHolding);
const label = computed(() => {
  if (isDefault.value) return t(optional.value ? 'investment.optionalDefault' : 'investment.default');
  return t(props.purpose === 'payment' ? 'investment.paidFrom' : 'investment.receiveIn');
});
const canLink = computed(() => auth.isAdmin || auth.user?.id === props.ownerUserId);
const accounts = ref<AccountOption[]>([]);
const loading = ref(false);
const failed = ref(false);
const options = computed(() => cashAccounts(accounts.value, props.ownerUserId));
// A default account never posts cash, even when required for a new holding.
const date = computed(() => isDefault.value ? '' : props.date ?? '');
const tooEarly = computed(() => openingAfterDate(options.value, date.value));
const accountId = computed(() => fundingAccountId(choice.value, options.value, date.value, props.holding));
const selected = computed(() => options.value.find(item => item.id === accountId.value));
const missingLabel = computed(() => {
  const name = props.holding?.defaultAccountName;
  if (!optional.value || !name) return t('accounts.unavailable');
  return demoAwareLabel(name) + ' · ' + t(props.holding?.defaultAccountArchived ? 'common.archived' : 'accounts.unavailable');
});
const hint = computed(() => {
  if (optional.value) return '';
  if (!isDefault.value && selected.value && date.value < selected.value.openedOn) {
    return t('accounts.availableFrom', { date: selected.value.openedOn });
  }
  if (accountId.value && !selected.value) return t('accounts.unavailable');
  if (tooEarly.value) return t('investment.tooEarly', { date: tooEarly.value });
  return '';
});
const canSave = computed(() => optional.value ||
  (canLink.value && !loading.value && !failed.value && !!selected.value && !hint.value));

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

watch(canLink, allowed => {
  if (allowed && !accounts.value.length) void load();
}, { immediate: true });

defineExpose({ accountId, canSave });
</script>

<template>
  <el-form-item
    :label="label"
    :required="!optional"
    class="account-field"
  >
    <span v-if="!canLink" class="field-hint">{{ t('investment.ownerOnly') }}</span>
    <span v-else-if="loading" class="field-hint">{{ t('common.loading') }}</span>
    <template v-else-if="failed">
      <span class="field-error-text">{{ t('common.loadFailed') }}</span>
      <el-button link type="primary" @click="load">{{ t('accounts.retry') }}</el-button>
    </template>
    <div v-else-if="newHolding && tooEarly" class="early-purchase" role="status">
      <span class="field-hint">{{ t('investment.beforeOpening', { date: tooEarly }) }}</span>
      <el-button link type="primary" @click="emit('backfill')">{{ t('investment.switchToExisting') }}</el-button>
    </div>
    <template v-else>
      <el-select
        v-if="options.length || (optional && accountId)"
        :model-value="accountId ?? (optional ? '' : undefined)"
        :empty-values="[null, undefined]"
        :placeholder="t('accounts.choose')"
        @update:model-value="choice = $event || null"
      >
        <el-option v-if="optional" :label="t('accounts.unlinked')" value="" />
        <el-option v-if="accountId && !selected" :value="accountId" :label="missingLabel" disabled />
        <el-option
          v-for="item in options"
          :key="item.id"
          :value="item.id"
          :label="demoAwareLabel(item.name)"
          :disabled="!isDefault && date < item.openedOn"
        >
          {{ demoAwareLabel(item.name) }}
          <template v-if="!isDefault && date < item.openedOn"> · {{ item.openedOn }}</template>
        </el-option>
      </el-select>
      <span v-if="hint" class="field-error-text">{{ hint }}</span>
      <span v-else-if="!isDefault && holding?.defaultAccountId && !accountId" class="field-hint">
        {{ t(holding.defaultAccountArchived ? 'investment.archivedDefault' : 'investment.unavailableDefault') }}
      </span>
      <span v-else-if="!isDefault && newHolding && options.length" class="field-hint">
        {{ t('investment.paymentDefault') }}
      </span>
      <span v-else-if="optional && (options.length || accountId)" class="field-hint">
        {{ t('investment.defaultHint') }}
      </span>
      <template v-if="!options.length">
        <span class="field-hint">
          {{ optional ? t('investment.noDefault') : t('investment.noAccount', { owner: demoAwareLabel(ownerName) }) }}
          <RouterLink to="/accounts" target="_blank" rel="noopener" class="account-link">
            {{ t('nav.accounts') }} ↗
          </RouterLink>
        </span>
        <el-button link type="primary" @click="load">{{ t('accounts.retry') }}</el-button>
      </template>
    </template>
  </el-form-item>
</template>

<style scoped>
.account-field { min-width: 0; overflow-wrap: anywhere; }
.account-field .field-hint,
.field-error-text { line-height: 1.5; margin-top: 0.35rem; }
.account-link { color: var(--color-accent); }
.early-purchase {
  display: grid;
  gap: 0.45rem;
  justify-items: start;
  background: var(--color-surface-low);
  border-radius: var(--radius-control);
  padding: 0.65rem 0.85rem;
}
.early-purchase .field-hint { margin: 0; }
.early-purchase .el-button { white-space: normal; text-align: start; line-height: 1.4; }
</style>
