<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Archive, ArchiveRestore, ArrowLeft, ArrowRightLeft, Banknote, Building2,
  ChevronRight, CreditCard, HandCoins, Landmark, Pencil, Plus, SlidersHorizontal, Wallet,
} from 'lucide-vue-next';
import {
  MESSAGES, accountGroup, isDebtType,
  type AccountView, type AccountHistoryItem,
} from '@family-finance/shared';
import { fetchAccount, fetchAccounts, updateAccount } from '../../api/accounts';
import { ApiError } from '../../api/client';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { demoAwareLabel, txTypeLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';
import AccountEditor from '../accounts/AccountEditor.vue';
import type { AccountAction, AccountFilter } from '../accounts/accountForm';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const modals = useModalsStore();
const { t } = useI18n();
const { formatMoney, formatSignedProfit } = useMoney();
const icons = { bank: Landmark, cash: Banknote, wallet: Wallet, credit: CreditCard, asset: Building2, loan: HandCoins };
const filters = ['all', 'liquid', 'other', 'debt', 'archived'] as const;
const group = computed(() => filters.find(key => key === route.query.group) ?? 'all');
const memberId = computed(() => typeof route.query.memberId === 'string' ? route.query.memberId : '');
const accountId = computed(() => typeof route.query.accountId === 'string' ? route.query.accountId : '');

const accounts = ref<AccountView[]>([]);
const selected = ref<AccountView>();
const history = ref<AccountHistoryItem[]>([]);
const loading = ref(false);
const loadError = ref('');
const archiving = ref(false);
const action = ref<AccountAction>();
const editable = computed(() => accounts.value.filter(item => item.canEdit && !item.archivedAt));
const visible = computed(() => accounts.value.filter(item => {
  if (memberId.value && item.ownerUserId !== memberId.value) return false;
  if (group.value === 'archived') return Boolean(item.archivedAt);
  return !item.archivedAt && (group.value === 'all' || accountGroup(item) === group.value);
}));

function filterLabel(value: AccountFilter) {
  if (value === 'all') return t('common.all');
  if (value === 'archived') return t('common.archived');
  return t(`accounts.${value}`);
}

function setFilters(nextGroup: AccountFilter, nextMember: string) {
  void router.replace({ query: {
    ...route.query,
    group: nextGroup === 'all' ? undefined : nextGroup,
    memberId: nextMember || undefined,
  } });
}

function eventLabel(item: AccountHistoryItem) {
  if (item.type === 'adjustment') return t('accounts.adjustment');
  if (item.type !== 'transfer') return txTypeLabel(item.type);
  if (!item.counterparty) return t('accounts.transfer');
  return t(item.amountCents < 0 ? 'accounts.out' : 'accounts.in', { name: demoAwareLabel(item.counterparty) });
}

let requestId = 0;
async function reload() {
  const request = ++requestId;
  loading.value = true;
  loadError.value = '';
  action.value = undefined;
  try {
    const [list, detail] = await Promise.all([
      fetchAccounts(),
      accountId.value ? fetchAccount(accountId.value) : undefined,
      dict.loadMembers(),
    ]);
    if (request !== requestId) return;
    auth.setToday(list.today);
    selected.value = detail?.account;
    history.value = detail?.items ?? [];
    accounts.value = list.items;
  } catch (error) {
    if (request !== requestId) return;
    loadError.value = error instanceof ApiError ? error.message : t('common.loadFailed');
  } finally {
    if (request === requestId) loading.value = false;
  }
}

function saved() {
  if (action.value === 'create') setFilters('all', '');
  ui.showToast(MESSAGES.savedToast, 'success');
  void reload();
}

async function archive(account: AccountView) {
  const archived = !account.archivedAt;
  if (archived && !(await ui.confirm({
    title: t('accounts.archive'),
    message: t('accounts.archiveBody', { name: account.name }),
    confirmLabel: t('accounts.archive'),
  }))) return;
  archiving.value = true;
  try {
    await updateAccount(account.id, { version: account.version, archived });
    setFilters(archived ? 'archived' : 'all', memberId.value);
    saved();
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.saveFailed'), 'error');
    if (error instanceof ApiError && error.status === 409) void reload();
  } finally {
    archiving.value = false;
  }
}

watch([accountId, () => modals.ledgerVersion], reload, { immediate: true });
</script>

<template>
  <section class="stack-lg accounts">
    <header class="page-header">
      <div>
        <RouterLink v-if="accountId" replace :to="{ query: { ...route.query, accountId: undefined } }" class="back">
          <ArrowLeft :size="16" /> {{ t('accounts.back') }}
        </RouterLink>
        <template v-else>
          <h1 class="page-title">{{ t('accounts.title') }}</h1>
          <p class="page-subtitle">{{ t('accounts.intro') }}</p>
        </template>
      </div>
      <div v-if="!isDemo && !accountId && !loading && !loadError" class="row-wrap">
        <button v-if="editable.length >= 2" class="btn btn-secondary" @click="action = 'transfer'">
          <ArrowRightLeft :size="16" /> {{ t('accounts.transfer') }}
        </button>
        <button class="btn btn-primary" @click="action = 'create'">
          <Plus :size="17" /> {{ t('accounts.create') }}
        </button>
      </div>
    </header>

    <el-skeleton v-if="loading" :rows="5" animated />
    <div v-else-if="loadError" class="stack-sm">
      <FieldErrors :summary="loadError" />
      <div><button class="btn btn-secondary" @click="reload">{{ t('common.refreshLatest') }}</button></div>
    </div>

    <template v-else-if="selected">
      <div class="hero-dark-card">
        <div class="row-wrap">
          <component :is="icons[selected.type]" :size="20" />
          <span>{{ t(`accounts.${selected.type}`) }} · {{ demoAwareLabel(selected.ownerNickname) }}</span>
          <span v-if="selected.archivedAt" class="badge">{{ t('common.archived') }}</span>
          <span v-else-if="!selected.canEdit || isDemo" class="badge">{{ t('common.readOnly') }}</span>
        </div>
        <div class="row-between detail-head">
          <h1>{{ demoAwareLabel(selected.name) }}</h1>
          <div class="stack-xs">
            <span>{{ t('accounts.balance') }}</span>
            <strong class="mono" :class="{ owed: selected.balanceCents < 0 }">
              {{ formatMoney(selected.balanceCents) }}
            </strong>
          </div>
        </div>
      </div>

      <div v-if="selected.canEdit && !isDemo" class="stack-sm">
        <div class="row-wrap" :class="{ 'account-actions': !selected.archivedAt }">
          <template v-if="!selected.archivedAt">
            <button class="btn btn-primary" :disabled="archiving" @click="action = 'adjust'">
              <SlidersHorizontal :size="16" />
              {{ selected.type === 'asset' ? t('accounts.value') : t('accounts.adjust') }}
            </button>
            <button class="btn btn-secondary" :disabled="archiving || editable.length < 2" @click="action = 'transfer'">
              <ArrowRightLeft :size="16" /> {{ t('accounts.transfer') }}
            </button>
            <button class="btn btn-secondary" :disabled="archiving" @click="action = 'rename'">
              <Pencil :size="16" /> {{ t('common.edit') }}
            </button>
          </template>
          <button class="btn btn-secondary" :disabled="archiving || selected.balanceCents !== 0" @click="archive(selected)">
            <component :is="selected.archivedAt ? ArchiveRestore : Archive" :size="16" />
            {{ selected.archivedAt ? t('accounts.restore') : t('accounts.archive') }}
          </button>
        </div>
        <div v-if="!selected.archivedAt && (editable.length < 2 || selected.balanceCents)" class="row-wrap field-hint">
          <span v-if="editable.length < 2">{{ t('accounts.needTwo') }}</span>
          <span v-if="selected.balanceCents">{{ t('accounts.archiveHint') }}</span>
        </div>
      </div>

      <div class="card">
        <h2 class="accent-bar-title">{{ t('accounts.history') }}</h2>
        <div v-for="item in history" :key="item.type + item.id" class="activity">
          <div class="stack-xs">
            <strong>{{ eventLabel(item) }}</strong>
            <span class="field-hint">
              {{ item.occurredOn }} <template v-if="item.note">· {{ demoAwareLabel(item.note) }}</template>
            </span>
          </div>
          <strong class="mono" :class="{ incoming: item.type === 'income', outgoing: item.type === 'expense' }">
            {{ formatSignedProfit(item.amountCents) }}
          </strong>
        </div>
        <div class="activity">
          <div class="stack-xs">
            <strong>{{ t('accounts.opening') }}</strong>
            <span class="field-hint">{{ selected.openedOn }}</span>
          </div>
          <strong class="mono">
            {{ formatMoney(isDebtType(selected.type) ? -selected.openingCents : selected.openingCents) }}
          </strong>
        </div>
      </div>
    </template>

    <template v-else>
      <div v-if="isDemo" class="alert alert-info">{{ t('accounts.demo') }}</div>
      <div v-if="accounts.length || group !== 'all' || memberId" class="stack-sm">
        <div class="row-wrap">
          <div class="segmented" role="group" :aria-label="t('accounts.group')">
            <button
              v-for="option in filters" :key="option"
              class="segmented-item" :class="{ active: group === option }"
              :aria-pressed="group === option" @click="setFilters(option, memberId)"
            >
              {{ filterLabel(option) }}
            </button>
          </div>
        </div>
        <MemberFilterBar
          v-if="dict.members.length > 1 || memberId"
          :members="dict.members" :model-value="memberId"
          @update:model-value="setFilters(group, $event)"
        />
      </div>

      <div v-if="!visible.length" class="card empty-state">
        <Wallet :size="30" :stroke-width="1.5" />
        <template v-if="!accounts.length">
          <h2 class="empty-state-title">{{ t('accounts.empty') }}</h2>
          {{ t('accounts.emptyHint') }}
        </template>
        <template v-else>
          <h2 class="empty-state-title">{{ t('accounts.emptyFilter') }}</h2>
          <button class="btn btn-soft" @click="setFilters(group === 'all' && !memberId ? 'archived' : 'all', '')">
            {{ group === 'all' && !memberId ? t('common.archived') : t('accounts.clear') }}
          </button>
        </template>
      </div>

      <div v-else class="account-grid">
        <RouterLink
          v-for="account in visible"
          :key="account.id"
          :to="{ query: { ...route.query, accountId: account.id } }"
          class="card stack-md account-card"
        >
          <div class="row-between">
            <span class="metric-icon" :class="accountGroup(account)">
              <component :is="icons[account.type]" :size="19" :stroke-width="1.75" />
            </span>
            <div class="stack-xs account-label">
              <strong>{{ demoAwareLabel(account.name) }}</strong>
              <span class="field-hint">{{ t(`accounts.${account.type}`) }} · {{ demoAwareLabel(account.ownerNickname) }}</span>
            </div>
            <ChevronRight :size="17" class="chevron" />
          </div>
          <div class="row-between amount">
            <span class="metric-label">{{ t('accounts.balance') }}</span>
            <strong class="mono" :class="{ outgoing: account.balanceCents < 0 }">
              {{ formatMoney(account.balanceCents) }}
            </strong>
          </div>
        </RouterLink>
      </div>
    </template>

    <AccountEditor
      v-if="action" :action="action" :account="selected" :editable="editable"
      :group="group" :member-id="memberId"
      @close="action = undefined" @saved="saved" @reload="reload"
    />
  </section>
</template>

<style scoped>
.accounts {
  min-width: 0;
  overflow-wrap: anywhere;
}
.back {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--color-accent);
  font-weight: 600;
}
.account-grid {
  display: grid;
  gap: 1rem;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
}
.account-card {
  justify-content: space-between;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.account-card:hover,
.account-card:focus-visible {
  border-color: var(--color-accent-bright);
  box-shadow: var(--shadow-level-2);
}
.account-label {
  flex: 1;
  font-size: 16px;
}
.metric-icon {
  width: 40px;
  height: 40px;
  flex: none;
}
.liquid {
  color: var(--color-accent);
}
.debt {
  color: var(--color-rose);
  background: var(--color-rose-bg);
}
.other {
  color: var(--color-emerald);
  background: var(--color-emerald-bg);
}
.chevron {
  flex: none;
  color: var(--color-placeholder);
}
.amount {
  flex-wrap: wrap;
  padding-top: 0.85rem;
  border-top: 1px solid var(--color-divider);
  font-size: 17px;
  line-height: 1.3;
}
.detail-head {
  flex-wrap: wrap;
}
.detail-head h1,
.detail-head strong {
  margin: 0;
  font-size: clamp(22px, 3vw, 30px);
  line-height: 1.3;
}
.detail-head .owed {
  color: #fda4af;
}
.activity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 1rem 0;
}
.activity + .activity {
  border-top: 1px solid var(--color-divider);
}
.activity > div {
  flex: 1 1 130px;
}
.activity:last-child {
  padding-bottom: 0;
}
.incoming {
  color: var(--color-ledger-income);
}
.outgoing {
  color: var(--color-ledger-expense);
}
@media (max-width: 640px) {
  .detail-head {
    align-items: start;
    flex-direction: column;
  }
  .account-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .account-actions button {
    min-height: 42px;
    padding-inline: 0.4rem;
  }
  .segmented {
    flex: 1;
  }
  .segmented-item {
    min-height: 38px;
    flex: 1 1 auto;
    padding-inline: 0.12rem;
  }
}
</style>
