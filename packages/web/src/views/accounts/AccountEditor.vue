<script setup lang="ts">
import AppDialog from '../../components/common/AppDialog.vue';
import { computed, ref, watch } from 'vue';
import {
  ACCOUNT_TYPES, MESSAGES, centsToDecimalString, countChars, formatISODate, isDebtType,
  minRecordDate, validateAmount, validateDate, validateNote, validateValuationAmount,
  type AccountHistoryItem, type AccountType, type AccountView,
} from '@family-finance/shared';
import { adjustAccount, createAccount, transferAccounts, updateAccount } from '../../api/accounts';
import { ApiError } from '../../api/client';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { adjustmentCents, closingBalance, type AccountAction, type AccountFilter } from './accountForm';

const props = defineProps<{
  action: AccountAction;
  account?: AccountView;
  history: AccountHistoryItem[];
  editable: AccountView[];
  group: AccountFilter;
  memberId: string;
}>();
const emit = defineEmits<{ close: []; saved: []; reload: [] }>();
const { t } = useI18n();
const { currencyCode, currencySymbol, amountInputMode, amountPlaceholder, formatMoney, formatSignedProfit } = useMoney();
const auth = useAuthStore();
const dict = useDictionaryStore();
const saving = ref(false);
const error = ref('');
const conflict = ref(false);

const type = ref<AccountType>(props.group === 'debt' ? 'credit' : props.group === 'other' ? 'asset' : 'bank');
const name = ref(props.account?.name ?? '');
const owner = ref(auth.isAdmin && dict.activeMembers.some(member => member.id === props.memberId)
  ? props.memberId : auth.user?.id);
const date = ref(props.action === 'edit' && props.account ? props.account.openedOn : auth.today);
// The full account history is newest first, independent of the visible filters.
const firstActivity = computed(() => props.action === 'edit' ? props.history.at(-1)?.occurredOn : undefined);
const recorded = computed(() => props.action === 'adjust' && props.account
  ? closingBalance(props.account, props.history, date.value, auth.today, currencyCode.value)
  : null);
const amount = ref(recorded.value?.amount ?? '');
const owed = ref(recorded.value?.owed ?? false);
const note = ref('');
const fromId = ref(props.account?.id ?? '');
const toId = ref('');
const source = computed(() => props.editable.find(account => account.id === fromId.value));
const target = computed(() => props.editable.find(account => account.id === toId.value));
const earliest = computed(() => {
  if (props.action === 'edit') return minRecordDate(auth.today);
  const accounts = props.action === 'transfer' ? [source.value, target.value] : [props.account];
  return accounts.reduce((min, item) => item && item.openedOn > min ? item.openedOn : min, minRecordDate(auth.today));
});
const delta = computed(() => recorded.value
  ? adjustmentCents(recorded.value, amount.value, owed.value, currencyCode.value)
  : null);

// Never carry a target amount from one statement date to a different day.
const drafts = new Map<string, { amount: string; owed: boolean }>();
watch(date, (next, previous) => {
  if (!recorded.value) return;
  drafts.set(previous, { amount: amount.value, owed: owed.value });
  const target = drafts.get(next) ?? recorded.value;
  amount.value = target.amount;
  owed.value = target.owed;
  error.value = '';
});
const title = computed(() => props.action === 'adjust' && props.account?.type === 'asset'
  ? t('accounts.value') : t(`accounts.${props.action}`));
const amountLabel = computed(() => {
  if (props.action === 'transfer') return t('common.amountWithCurrency');
  if (props.action === 'adjust') return t(date.value === auth.today ? 'accounts.target' : 'accounts.statementTarget');
  if (isDebtType(type.value)) return t('accounts.openingDebt');
  return type.value === 'asset' ? t('accounts.openingAsset') : t('accounts.openingCash');
});

function disableDate(value: Date) {
  const iso = formatISODate(value);
  return iso < earliest.value || iso > auth.today || (firstActivity.value !== undefined && iso > firstActivity.value);
}

function validationError(): string {
  if (props.action === 'create' || props.action === 'edit') {
    if (!name.value.trim() || countChars(name.value.trim()) > 32) return t('accounts.nameRequired');
    if (props.action === 'edit') {
      if (date.value === props.account?.openedOn) return '';
      if (firstActivity.value && date.value > firstActivity.value) {
        return t('accounts.openingLimit', { date: firstActivity.value });
      }
      return validateDate(date.value, auth.today);
    }
    if (!owner.value) return t('common.checkInput');
  }
  if (props.action === 'transfer' && (!source.value || !target.value || fromId.value === toId.value)) {
    return t('accounts.chooseBoth');
  }
  const amountError = props.action === 'transfer'
    ? validateAmount(amount.value, currencyCode.value)
    : validateValuationAmount(amount.value, currencyCode.value);
  if (amountError) return amountError;
  if (delta.value === 0) return t('accounts.unchanged');
  if (delta.value !== null) {
    const changeError = validateAmount(centsToDecimalString(Math.abs(delta.value), currencyCode.value), currencyCode.value);
    if (changeError) return changeError;
  }
  if (date.value < earliest.value) return t('accounts.availableFrom', { date: earliest.value });
  return validateDate(date.value, auth.today) || validateNote(note.value);
}

async function save() {
  if (saving.value || conflict.value) return;
  error.value = validationError();
  if (error.value) return;
  saving.value = true;
  try {
    const { action, account } = props;
    if (action === 'create' && owner.value) {
      await createAccount({
        name: name.value.trim(), type: type.value, ownerUserId: owner.value,
        openingAmount: amount.value, openedOn: date.value,
      });
    } else if (action === 'edit' && account) {
      await updateAccount(account.id, { version: account.version, name: name.value.trim(), openedOn: date.value });
    } else if (action === 'adjust' && account && delta.value !== null) {
      await adjustAccount(account.id, {
        version: account.version, amount: centsToDecimalString(delta.value, currencyCode.value),
        occurredOn: date.value, note: note.value.trim(),
      });
    } else if (action === 'transfer' && source.value && target.value) {
      await transferAccounts({
        fromAccountId: source.value.id, fromVersion: source.value.version,
        toAccountId: target.value.id, toVersion: target.value.version,
        amount: amount.value, occurredOn: date.value, note: note.value.trim(),
      });
    } else {
      error.value = t('common.checkInput');
      return;
    }
    emit('saved');
  } catch (cause) {
    error.value = cause instanceof ApiError ? cause.message : MESSAGES.networkSaveFailed;
    conflict.value = cause instanceof ApiError && cause.code === 'VERSION_CONFLICT';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppDialog
    :busy="saving"
    :model-value="true"
    width="500px"
    align-center
    class="responsive-dialog"
    :title="title"
    :close-on-click-modal="false"
    @close="emit('close')"
  >
    <el-form label-position="top" :disabled="saving || conflict" @submit.prevent="save">
      <template v-if="action === 'create'">
        <div class="form-grid" :class="{ 'form-grid-2': auth.isAdmin }">
          <el-form-item :label="t('accounts.type')" required>
            <el-select v-model="type">
              <el-option v-for="option in ACCOUNT_TYPES" :key="option" :value="option" :label="t(`accounts.${option}`)" />
            </el-select>
          </el-form-item>
          <el-form-item v-if="auth.isAdmin" :label="t('accounts.owner')" required>
            <el-select v-model="owner">
              <el-option
                v-for="member in dict.activeMembers"
                :key="member.id"
                :value="member.id"
                :label="demoAwareLabel(member.nickname)"
              />
            </el-select>
          </el-form-item>
        </div>
      </template>

      <el-form-item v-if="action === 'create' || action === 'edit'" :label="t('accounts.name')" required>
        <el-input v-model="name" :placeholder="t('accounts.nameHint')" />
      </el-form-item>

      <template v-if="action === 'transfer'">
        <el-form-item :label="t('accounts.from')" required>
          <el-select v-model="fromId" :placeholder="t('accounts.choose')" @change="toId === fromId && (toId = '')">
            <el-option
              v-for="item in editable" :key="item.id" :value="item.id"
              :label="item.name + ' · ' + item.ownerNickname"
            />
          </el-select>
          <span v-if="source" class="field-hint">{{ t('accounts.balance') }} · {{ formatMoney(source.balanceCents) }}</span>
        </el-form-item>
        <el-form-item :label="t('accounts.to')" required>
          <el-select v-model="toId" :placeholder="t('accounts.choose')">
            <el-option
              v-for="item in editable" :key="item.id" :value="item.id" :disabled="item.id === fromId"
              :label="item.name + ' · ' + item.ownerNickname"
            />
          </el-select>
          <span v-if="target" class="field-hint">{{ t('accounts.balance') }} · {{ formatMoney(target.balanceCents) }}</span>
        </el-form-item>
      </template>

      <el-form-item v-if="recorded" :label="t('accounts.statementDate')" required>
        <el-date-picker
          v-model="date" type="date" value-format="YYYY-MM-DD" format="YYYY-MM-DD"
          :clearable="false" :disabled-date="disableDate"
        />
      </el-form-item>
      <div v-if="recorded && account" class="row-between adjustment">
        <div class="stack-xs">
          <strong>{{ account.name }}</strong>
          <span class="field-hint">
            {{ t(date === auth.today ? 'accounts.balance' : 'accounts.closingBalance') }} ·
            <strong class="mono">{{ formatMoney(recorded.balanceCents) }}</strong>
          </span>
        </div>
        <el-segmented
          v-model="owed"
          :options="[
            { value: false, label: t('accounts.positive') },
            { value: true, label: t('accounts.negative') },
          ]"
        />
      </div>

      <template v-if="action !== 'edit'">
        <el-form-item :label="amountLabel" required>
          <el-input
            v-model="amount"
            :inputmode="amountInputMode"
            :placeholder="amountPlaceholder"
            size="large"
            class="mono"
          >
            <template #prefix>{{ currencySymbol }}</template>
          </el-input>
        </el-form-item>
        <div v-if="account && delta !== null" class="preview stack-xs" aria-live="polite">
          <div class="row-between">
            <span>{{ t('accounts.adjustment') }}</span>
            <strong class="mono">{{ formatSignedProfit(delta) }}</strong>
          </div>
          <div class="row-between">
            <span>{{ t('accounts.projected') }}</span>
            <strong class="mono">{{ formatMoney(account.balanceCents + delta) }}</strong>
          </div>
        </div>
      </template>
      <el-form-item v-if="action !== 'adjust'" :label="action === 'transfer' ? t('common.date') : t('accounts.openedOn')" required>
        <el-date-picker
          v-model="date" type="date" value-format="YYYY-MM-DD" format="YYYY-MM-DD"
          :clearable="false" :disabled-date="disableDate"
        />
        <span v-if="firstActivity" class="field-hint">{{ t('accounts.openingLimit', { date: firstActivity }) }}</span>
      </el-form-item>
      <p v-if="action === 'create'" class="field-hint">
        {{ isDebtType(type) ? t('accounts.debtHint') : t('accounts.exclusion') }}
      </p>
      <template v-if="action === 'transfer' || action === 'adjust'">
        <el-form-item :label="t('common.optionalNote')">
          <el-input v-model="note" clearable />
        </el-form-item>
        <p class="field-hint">{{ t('accounts.noIncome') }}</p>
        <p v-if="action === 'adjust' && date < auth.today" class="field-hint">{{ t('accounts.backdated') }}</p>
        <p v-else-if="action === 'adjust' && account?.type !== 'asset'" class="field-hint">{{ t('accounts.reconcile') }}</p>
      </template>
    </el-form>
    <FieldErrors :summary="error" />
    <template #footer>
      <el-button :disabled="saving" @click="emit('close')">{{ t('common.cancel') }}</el-button>
      <el-button v-if="conflict" type="primary" @click="emit('reload')">{{ t('common.refreshLatest') }}</el-button>
      <el-button v-else type="primary" :loading="saving" @click="save">
        {{ action === 'transfer' ? t('accounts.transfer') : t('common.save') }}
      </el-button>
    </template>
  </AppDialog>
</template>

<style scoped>
.adjustment {
  margin-bottom: 1rem;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.preview {
  margin-bottom: 1rem;
  padding: 0.75rem;
  background: var(--color-surface-low);
  border-radius: var(--radius-control);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.preview .row-between { flex-wrap: wrap; gap: 0.25rem; }
.form-grid {
  row-gap: 0;
}
.field-hint {
  line-height: 1.5;
  margin: 0.35rem 0;
}
</style>
