<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowRight, BarChart3, Download, Eye, EyeOff, Plus, ReceiptText, Sparkles, TrendingUp, Wallet } from 'lucide-vue-next';
import { centsToDecimalString, csvEscape, type WealthOverview } from '@family-finance/shared';
import { fetchWealth } from '../../api/accounts';
import { ApiError } from '../../api/client';
import { csvExportUrl } from '../../api/csv';
import { fetchHoldingsOverview, type EnrichedHolding } from '../../api/holdings';
import {
  fetchRecentTransactions,
  fetchMonthTransactions,
  type EnrichedTransaction,
  type MonthTransactionsResponse,
} from '../../api/transactions';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import AmountText from '../../components/common/AmountText.vue';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { categoryLabel, demoAwareLabel, localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { holdingAllocation } from '../holdings/allocation';
import OverviewActivity from './OverviewActivity.vue';
import OverviewDetails, { type OverviewDetail } from './OverviewDetails.vue';
import OverviewDonut from './OverviewDonut.vue';
import OverviewMetrics from './OverviewMetrics.vue';
import OverviewTrend from './OverviewTrend.vue';
import { useLedgerMember } from './useLedgerMember';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const router = useRouter();
const { locale, t } = useI18n();
const { currencyCode } = useMoney();
const masked = ref(false);
const memberId = useLedgerMember();
const detail = ref<OverviewDetail | null>(null);
const loading = ref(true);
const error = ref('');
const dashboard = shallowRef<{
  wealth: WealthOverview;
  month: MonthTransactionsResponse;
  recent: EnrichedTransaction[];
  holdings: EnrichedHolding[];
  maturing: EnrichedHolding[];
  stale: EnrichedHolding[];
}>();

const accountRoute = computed(() => ({ path: '/accounts', query: { memberId: memberId.value || undefined } }));
const holdingsRoute = computed(() => ({ path: '/holdings', query: { memberId: memberId.value || undefined } }));
const ledgerRoute = computed(() => ({ path: '/ledger', query: { memberId: memberId.value || undefined } }));
const reportRoute = computed(() => ({ path: '/month', query: { memberId: memberId.value || undefined } }));
const updatedAt = computed(() => {
  if (!dashboard.value) return '';
  const date = new Date(dashboard.value.wealth.updatedAt);
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: auth.family?.timezone,
  }).format(date);
});
const assets = computed(() => {
  const current = dashboard.value?.wealth.current;
  if (!current) return [];
  return [
    { key: 'holdings', label: t('overview.holdings'), cents: current.holdingsCents },
    { key: 'liquid', label: t('overview.liquid'), cents: current.liquidCents },
    { key: 'other', label: t('accounts.other'), cents: current.otherAssetsCents },
  ];
});
const holdings = computed(() => holdingAllocation(dashboard.value?.holdings ?? [])
  .filter(row => row.cents > 0)
  .sort((a, b) => b.cents - a.cents));
const expenses = computed(() => (dashboard.value?.month.expenseBreakdown.rows ?? [])
  .map(row => ({ key: row.id, label: categoryLabel(row.name), cents: row.cents })));
const savings = computed(() => {
  const totals = dashboard.value?.month.totals;
  if (!totals?.income) return { rate: '—', progress: 0 };
  const ratio = totals.balance / totals.income;
  const rate = new Intl.NumberFormat(locale.value, {
    style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1,
  }).format(ratio);
  return { rate, progress: Math.max(0, Math.min(100, ratio * 100)) };
});

let request = 0;
async function loadDashboard() {
  const ticket = ++request;
  const id = memberId.value || undefined;
  loading.value = true;
  error.value = '';
  detail.value = null;
  dashboard.value = undefined;
  try {
    const [wealth, month, recent, investments] = await Promise.all([
      fetchWealth(id),
      fetchMonthTransactions({ memberId: id }),
      fetchRecentTransactions(id),
      fetchHoldingsOverview(id),
      dict.loadMembers(),
    ]);
    if (ticket !== request) return;
    auth.setToday(wealth.today);
    dashboard.value = {
      wealth, month, recent: recent.items,
      holdings: investments.groups.flatMap(group => group.items),
      maturing: investments.attention.maturingOrOverdue,
      stale: investments.attention.staleValuation,
    };
  } catch (cause) {
    if (ticket === request) {
      error.value = cause instanceof ApiError ? localizeMessage(cause.message) : t('overview.loadError');
    }
  } finally {
    if (ticket === request) loading.value = false;
  }
}

watch([memberId, () => modals.ledgerVersion, () => modals.holdingsVersion], loadDashboard, { immediate: true });

function openAssets(key?: string) {
  if (key === 'liquid' || key === 'other') {
    void router.push({ ...accountRoute.value, query: { ...accountRoute.value.query, group: key } });
  } else {
    detail.value = { kind: key === 'holdings' || key === 'worth' ? key : 'assets' };
  }
}

function exportReport(command: string) {
  if (isDemo || masked.value || !dashboard.value) return;
  if (command === 'ledger') {
    window.location.href = csvExportUrl(locale.value, memberId.value);
    return;
  }
  const { wealth, month } = dashboard.value;
  const { current } = wealth;
  const owner = dict.members.find(member => member.id === memberId.value)?.nickname ?? t('ledger.allMembers');
  const safe = (text: string) => /^\s*[=+@-]/.test(text) ? "'" + text : text;
  const rows = [[
    t('common.date'), t('members.colMember'), t('overview.section'),
    t('overview.item'), t('common.amountWithCurrency'),
  ]];
  const record = (section: string, label: string, cents: number, date = wealth.today) => {
    rows.push([date, safe(owner), section, safe(label), centsToDecimalString(cents, currencyCode.value)]);
  };
  record(t('nav.overview'), t('overview.totalAssets'), current.totalAssetsCents);
  record(t('nav.overview'), t('overview.debt'), current.liabilitiesCents);
  record(t('nav.overview'), t('overview.netWorth'), current.netWorthCents);
  for (const row of assets.value) record(t('overview.assetsChart'), row.label, row.cents);
  for (const row of holdings.value) record(t('overview.holdingsChart'), row.label, row.cents);
  for (const row of expenses.value) record(t('overview.expensesChart'), row.label, row.cents);
  record(t('overview.cashflow'), t('overview.income'), month.totals.income);
  record(t('overview.cashflow'), t('overview.expenses'), month.totals.expense);
  record(t('overview.cashflow'), t('overview.balance'), month.totals.balance);
  for (const row of wealth.history) {
    record(t('overview.trend'), t('overview.netWorth'), row.netWorthCents, row.date);
  }
  const csv = rows.map(row => row.map(csvEscape).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  link.download = t('nav.overview') + '-' + wealth.today + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
</script>

<template>
  <section class="overview stack-lg" :aria-busy="loading">
    <header class="welcome-banner row-between">
      <div class="desktop-only row-wrap">
        <span class="banner-icon"><Sparkles :size="16" :stroke-width="1.75" /></span>
        <span class="banner-text">
          <strong>{{ t('overview.bannerTitle') }}</strong> /
          {{ demoAwareLabel(auth.family?.name) }} ·
          {{ t('overview.membersCount', { count: dict.activeMembers.length }) }}
        </span>
      </div>
      <div class="mobile-only greeting">
        <el-avatar :size="36" class="greeting-avatar">
          {{ demoAwareLabel(auth.user?.nickname, 'F')[0] }}
        </el-avatar>
        <div>
          <strong>{{ demoAwareLabel(auth.user?.nickname) }}</strong>
          <span class="field-hint">{{ demoAwareLabel(auth.family?.name) }}</span>
        </div>
      </div>
      <div class="row-wrap toolbar">
        <span v-if="dashboard" class="desktop-only field-hint mono">
          {{ t('overview.updated', { time: updatedAt }) }}
        </span>
        <el-button
          circle plain size="small" type="primary" class="eye"
          :aria-label="t('common.toggleAmounts')"
          :aria-pressed="masked"
          @click="masked = !masked"
        >
          <EyeOff v-if="masked" :size="15" /><Eye v-else :size="15" />
        </el-button>
        <el-dropdown v-if="!isDemo" trigger="click" :disabled="!dashboard || masked" @command="exportReport">
          <el-button
            link type="primary" class="export"
            :disabled="!dashboard || masked"
            :title="masked ? t('overview.hidden') : t('overview.export')"
            :aria-label="t('overview.export')"
          >
            <span class="desktop-only">{{ t('overview.export') }}</span>
            <Download :size="15" :stroke-width="1.75" />
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="report">{{ t('overview.report') }}</el-dropdown-item>
              <el-dropdown-item command="ledger">
                {{ t(memberId ? 'overview.exportMemberLedger' : 'overview.exportLedger') }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </header>

    <MemberFilterBar
      v-model="memberId"
      :members="dict.members"
      :label="t('holdingCreate.ownerLabel')"
      :hint="memberId ? t('overview.memberHint') : ''"
    />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-alert v-else-if="error" type="error" show-icon :closable="false" :title="error">
      <el-button link type="primary" @click="loadDashboard">{{ t('common.refreshLatest') }}</el-button>
    </el-alert>
    <template v-else-if="dashboard">
      <OverviewMetrics
        :wealth="dashboard.wealth"
        :holdings="dashboard.holdings"
        :member-id="memberId"
        :masked="masked"
        @open="openAssets"
      />
      <div class="mobile-only stack-sm">
        <div class="row-between">
          <span class="field-hint">{{ t('overview.updated', { time: updatedAt }) }}</span>
          <RouterLink :to="accountRoute" class="mini-link account-link">
            <Wallet :size="14" /> {{ t('nav.accounts') }}
          </RouterLink>
        </div>
        <div class="quick-actions">
          <el-button type="primary" round size="small" :icon="Plus" @click="modals.openTransactionCreate()">
            {{ t('nav.quickAdd') }}
          </el-button>
          <el-button plain round size="small" :icon="ReceiptText" @click="router.push(ledgerRoute)">
            {{ t('nav.ledgerShort') }}
          </el-button>
          <el-button plain round size="small" :icon="TrendingUp" @click="router.push(holdingsRoute)">
            {{ t('nav.holdings') }}
          </el-button>
          <el-button plain round size="small" :icon="BarChart3" @click="router.push(reportRoute)">
            {{ t('nav.monthShort') }}
          </el-button>
        </div>
      </div>

      <el-alert v-if="!dashboard.wealth.accounts.length" type="info" show-icon :closable="false">
        <span>{{ t('overview.noAccounts') }} </span>
        <RouterLink :to="accountRoute" class="mini-link">{{ t('accounts.create') }}</RouterLink>
      </el-alert>

      <div class="charts">
        <OverviewDonut
          kind="assets"
          :title="t('overview.assetsChart')"
          :caption="t('overview.totalAssets')"
          :empty="t('overview.noAssets')"
          :rows="assets.filter(row => row.cents > 0)"
          :masked="masked"
          @open="keys => openAssets(keys?.[0])"
        >
          <RouterLink class="mini-link" :to="accountRoute">{{ t('accounts.title') }}</RouterLink>
        </OverviewDonut>
        <OverviewDonut
          kind="holdings"
          :title="t('overview.holdingsChart')"
          :caption="t('overview.marketValue')"
          :empty="dashboard.holdings.length ? t('overview.noneValued') : t('overview.noActiveHoldings')"
          :rows="holdings"
          :masked="masked"
          @open="keys => detail = { kind: 'holdings', keys }"
        >
          <el-button v-if="!isDemo" plain size="small" type="primary" @click="modals.openHoldingCreate()">
            {{ t('overview.addHolding') }}
          </el-button>
        </OverviewDonut>
        <OverviewDonut
          kind="expenses"
          :title="t('overview.expensesChart')"
          :caption="t('overview.totalExpenses')"
          :empty="t('overview.noMonthExpense')"
          :rows="expenses"
          :masked="masked"
          @open="keys => detail = { kind: 'expenses', keys }"
        >
          <el-button plain size="small" type="primary" @click="modals.openTransactionCreate()">{{ t('nav.quickAdd') }}</el-button>
        </OverviewDonut>
      </div>

      <div class="summary">
        <OverviewTrend :history="dashboard.wealth.history" :masked="masked" />
        <el-card shadow="never">
          <RouterLink class="cashflow stack-md" :to="reportRoute">
            <div class="row-between">
              <h2 class="section-title">{{ t('overview.cashflow') }}</h2>
              <span class="mini-link row-wrap">{{ t('overview.fullReport') }} <ArrowRight :size="14" /></span>
            </div>
            <div class="row-between">
              {{ t('overview.income') }}
              <AmountText :masked="masked" :cents="dashboard.month.totals.income" mode="income" />
            </div>
            <div class="row-between">
              {{ t('overview.expenses') }}
              <AmountText :masked="masked" :cents="dashboard.month.totals.expense" mode="expense" />
            </div>
            <div class="row-between balance">
              {{ t('overview.balance') }}
              <AmountText :masked="masked" :cents="dashboard.month.totals.balance" mode="balance" />
            </div>
            <div class="stack-xs">
              <div class="metric-foot">
                <span>{{ t('overview.rate') }}</span>
                <span class="mono">{{ savings.rate }}</span>
              </div>
              <el-progress :percentage="savings.progress" :show-text="false" :stroke-width="5" />
            </div>
          </RouterLink>
        </el-card>
      </div>
      <OverviewActivity
        :member-id="memberId"
        :today="dashboard.wealth.today"
        :transactions="dashboard.recent"
        :holdings="dashboard.holdings"
        :maturing="dashboard.maturing"
        :stale="dashboard.stale"
        :masked="masked"
      />
      <OverviewDetails
        v-if="detail"
        :detail="detail"
        :member-id="memberId"
        :masked="masked"
        :current="dashboard.wealth.current"
        :assets="assets"
        :holdings="dashboard.holdings"
        :expenses="expenses"
        @close="detail = null"
        @select="detail = $event"
      />
    </template>
  </section>
</template>

<style scoped>
.overview {
  container: overview / inline-size;
  overflow-wrap: anywhere;
}

.greeting {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.greeting-avatar {
  background: var(--color-ink);
  color: #fff;
  font-weight: 700;
  flex-shrink: 0;
}

.greeting strong {
  display: block;
  font-size: 15px;
}

.toolbar { flex-shrink: 0; }
.export svg { margin-left: 0.3rem; }
.quick-actions { display: flex; gap: 0.45rem; overflow-x: auto; padding-bottom: 0.15rem; }
.quick-actions .el-button { margin: 0; padding-inline: 0.5rem; flex: 1 0 auto; }
@container overview (max-width: 380px) {
  .quick-actions .el-button { padding-inline: 0.3rem; }
  .quick-actions .el-button.is-plain :deep(.el-icon) { display: none; }
  .quick-actions .el-button.is-plain :deep(span) { margin-left: 0; }
}
.account-link { display: inline-flex; align-items: center; gap: 0.35rem; }

.mini-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent);
}

.charts,
.summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.1rem;
}

.cashflow {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-ink-variant);
}

.cashflow .row-between { flex-wrap: wrap; }
.cashflow .amount-text { font-size: 14px; font-weight: 600; }
.balance {
  border-top: 1px solid var(--color-divider);
  padding-top: 0.85rem;
  font-weight: 600;
  color: var(--color-ink);
}

.balance .amount-text { font-size: 18px; font-weight: 700; }

@media (min-width: 1024px) {
  .welcome-banner {
    flex-wrap: wrap;
    padding: 0.7rem 1.1rem;
    border-radius: var(--radius-md);
    background: var(--color-surface-low);
    border: 1px solid var(--color-border);
  }

  .banner-icon {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--color-surface-container);
    color: var(--color-accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .banner-text { font-size: 13px; color: var(--color-ink-variant); }
  .banner-text strong { color: var(--color-ink); }
  .toolbar { margin-left: auto; }

  .charts { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1.25rem; }
  .summary { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 1.25rem; }
}
</style>
