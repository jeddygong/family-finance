<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, ArrowDownLeft, ArrowRight, ArrowUpRight, Clock, Plus } from 'lucide-vue-next';
import type { EnrichedHolding } from '../../api/holdings';
import type { EnrichedTransaction } from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import { useI18n } from '../../i18n';
import { categoryLabel, demoAwareLabel, institutionLabel } from '../../i18n/domain';
import { useModalsStore } from '../../stores/modals';
import { useOverviewFormat } from './overviewFormat';

const props = defineProps<{
  today: string;
  transactions: EnrichedTransaction[];
  holdings: EnrichedHolding[];
  maturing: EnrichedHolding[];
  stale: EnrichedHolding[];
  masked: boolean;
  memberId: string;
}>();
const modals = useModalsStore();
const { t } = useI18n();
const { amount } = useOverviewFormat(() => props.masked);
const memberQuery = computed(() => ({ memberId: props.memberId || undefined }));
const ledgerRoute = computed(() => ({ path: '/ledger', query: memberQuery.value }));
const gain = computed(() => props.holdings.reduce((sum, item) => sum + item.summary.cumulativeGainCents, 0));
const syncIssues = computed(() => props.holdings.flatMap(item => {
  const market = item.market;
  return market?.mode === 'ready' && market.error
    ? [{ item, reason: t(`market.error.${market.error}`) }]
    : [];
}));
const alerts = computed(() => [
  ...props.maturing.slice(0, 4).map(item => ({ item, stale: false })),
  ...props.stale.slice(0, 4).map(item => ({ item, stale: true })),
]);

function maturityText(item: EnrichedHolding) {
  const days = item.summary.daysUntilMaturity;
  if (days === null) return '';
  if (days < 0) return t('overview.overdueDays', { days: Math.abs(days) });
  if (days === 0) return t('overview.dueToday');
  return t('overview.dueInDays', { days });
}
</script>

<template>
  <div class="activity">
    <el-card shadow="never">
      <div class="stack-md">
        <header class="row-between">
          <h2 class="section-title">{{ t('overview.recentActivityTitle') }}</h2>
          <RouterLink :to="ledgerRoute" class="mini-link row-wrap">
            {{ t('overview.viewAll') }} <ArrowRight :size="14" :stroke-width="1.75" />
          </RouterLink>
        </header>
        <el-empty v-if="!transactions.length" :description="t('overview.noEntries')" :image-size="60">
          <el-button type="primary" size="small" @click="modals.openTransactionCreate()">
            <Plus :size="14" />{{ t('nav.quickAdd') }}
          </el-button>
        </el-empty>
        <div v-else>
          <RouterLink
            v-for="row in transactions" :key="row.id" class="feed-row row-between"
            :to="{ path: '/ledger', query: { ...ledgerRoute.query, date: row.occurredOn } }"
          >
            <div class="feed-left">
              <span
                class="metric-icon feed-icon"
                :class="row.type === 'income' ? 'metric-icon-emerald' : 'metric-icon-blue'"
              >
                <ArrowDownLeft v-if="row.type === 'income'" :size="16" />
                <ArrowUpRight v-else :size="16" />
              </span>
              <div class="stack-xs">
                <strong>{{ categoryLabel(row.categoryName) }}</strong>
                <span class="field-hint">
                  {{ demoAwareLabel(row.createdByNickname) }}
                  <template v-if="row.accountName"> · {{ demoAwareLabel(row.accountName) }}</template>
                  <template v-if="row.note && !masked"> · {{ demoAwareLabel(row.note) }}</template>
                </span>
              </div>
            </div>
            <div class="feed-right mono">
              <strong :class="row.type">
                {{ amount(row.type === 'income' ? row.amountCents : -row.amountCents, { signed: true }) }}
              </strong>
              <span class="field-hint">
                {{ row.occurredOn === today ? t('overview.todayAt', { time: row.occurredAt.slice(11, 16) }) : row.occurredOn }}
              </span>
            </div>
          </RouterLink>
        </div>
      </div>
    </el-card>

    <el-card id="reminders" shadow="never">
      <div class="stack-md">
        <header class="row-between">
          <h2 class="section-title">{{ t('overview.alertsTitle') }}</h2>
          <RouterLink :to="{ path: '/holdings', query: memberQuery }" class="mini-link">{{ t('overview.manageHoldings') }}</RouterLink>
        </header>
        <div class="holdings-summary-banner stack-xs">
          <span class="field-hint">{{ t('overview.cumulativeGainLabel') }}</span>
          <AmountText
            :cents="gain" :mode="masked ? 'plain' : 'holding-gain'" :masked="masked"
            class="summary-banner-val"
          />
          <span class="field-hint">{{ t('overview.holdingsDisclaimerShort') }}</span>
        </div>
        <el-empty
          v-if="!alerts.length && !syncIssues.length" :description="t('overview.noAlerts')"
          :image-size="56"
        />
        <div v-else class="stack-sm">
          <RouterLink
            v-for="{ item, reason } in syncIssues.slice(0, 4)"
            :key="item.id"
            :to="{ path: '/holdings/' + item.id, query: memberQuery }"
            class="reminder-row row-between"
          >
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ demoAwareLabel(item.name) }}</strong>
                <el-tag size="small" type="warning" round>
                  <AlertTriangle :size="11" class="tag-ico" />{{ t('quotes.market') }}
                </el-tag>
              </div>
              <span class="field-hint">{{ reason }} {{ t('quotes.retained') }}</span>
            </div>
            <AmountText :cents="item.summary.currentMarketCents" :masked="masked" class="feed-amt" />
          </RouterLink>
          <RouterLink
            v-for="{ item, stale: isStale } in alerts"
            :key="item.id + isStale"
            :to="{ path: '/holdings/' + item.id, query: memberQuery }"
            class="reminder-row row-between"
          >
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ demoAwareLabel(item.name) }}</strong>
                <el-tag size="small" :type="isStale ? 'info' : 'warning'" round>
                  <Clock v-if="isStale" :size="11" class="tag-ico" />
                  <AlertTriangle v-else :size="11" class="tag-ico" />
                  {{ isStale ? t('overview.staleBadge') : maturityText(item) }}
                </el-tag>
              </div>
              <span class="field-hint mono">
                {{ institutionLabel(item.institutionName) }} ·
                {{ isStale ? t('overview.lastUpdated', { date: item.summary.lastValueUpdatedOn })
                  : t('overview.dueDate', { date: item.maturityOn ?? '' }) }}
              </span>
            </div>
            <AmountText :cents="item.summary.currentMarketCents" :masked="masked" class="feed-amt" />
          </RouterLink>
        </div>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.activity {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.1rem;
  overflow-wrap: anywhere;
}

@media (min-width: 1024px) {
  .activity {
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    gap: 1.25rem;
  }
}

#reminders { scroll-margin-top: calc(var(--topbar-height) + 16px); }
header { flex-wrap: wrap; }
.mini-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent);
}

.feed-row {
  padding: 0.7rem 0;
  border-bottom: 1px solid var(--color-divider);
}
.feed-row:last-child { border-bottom: none; }
.feed-row:hover { color: var(--color-accent); }
.feed-left {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  min-width: 0;
}
.feed-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
}
.feed-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  text-align: right;
  gap: 0.1rem;
  max-width: 56%;
  flex-shrink: 0;
}
.income { color: var(--color-ledger-income); }
.expense { color: var(--color-ledger-expense); }
.holdings-summary-banner {
  padding: 0.9rem 1rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-low);
}
.summary-banner-val {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
}
.reminder-row {
  flex-wrap: wrap;
  padding: 0.75rem 0.9rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}
.reminder-row:hover { border-color: var(--color-accent-bright); }
.tag-ico { margin-right: 3px; vertical-align: -1px; }
.feed-amt { font-weight: 700; }

@media (max-width: 360px) {
  .feed-icon { display: none; }
  .feed-right { font-size: 13px; }
}
</style>
