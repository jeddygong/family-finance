<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  AlertTriangle,
  ChevronRight,
  Building2,
  Settings2,
  ListChecks,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next';
import { MESSAGES } from '@family-finance/shared';
import type { EnrichedHolding, HoldingInstitutionGroup } from '../../api/holdings';
import { useHoldingsOverview } from './useHoldingsOverview';
import { canRefreshPrice, useMarketSync } from './useMarketSync';
import PerformancePanel from './PerformancePanel.vue';
import MarketUpdatePanel from './MarketUpdatePanel.vue';
import BatchValuationDialog from './BatchValuationDialog.vue';
import MemberFilterBar from '../../components/business/MemberFilterBar.vue';
import { useDictionaryStore } from '../../stores/dictionary';
import { useLedgerMember } from '../ledger/useLedgerMember';
import AmountText from '../../components/common/AmountText.vue';
import DonutChart from '../../components/common/DonutChart.vue';
import { isDemo } from '../../demo-mode';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import {
  demoAwareLabel,
  institutionLabel,
  localizeMessage,
} from '../../i18n/domain';
import { holdingAllocation } from './allocation';
import { useAuthStore } from '../../stores/auth';
import { useModalsStore } from '../../stores/modals';

const auth = useAuthStore();
const modals = useModalsStore();
const { t } = useI18n();
const {
  currencyCode, formatMoney, formatSignedProfit, formatRate, currencySymbol,
} = useMoney();

const dict = useDictionaryStore();
const memberId = useLedgerMember();
function listLink(query: { sort?: 'gain' | 'bought'; alerts?: '1' } = {}) {
  return { name: 'holdings-list', query: { ...query, owner: memberId.value || undefined } };
}

const batchOpen = ref(false);
const {
  activeItems, allHoldings, groups, settled, maturingOrOverdue, staleValuation, linkedMarket,
  loading, loadError, totals, hideAmounts, loadOverview,
} = useHoldingsOverview(() => batchOpen.value || !!syncing.value, memberId);
const { syncing, refreshPortfolio, refreshPrice, retryFailed } = useMarketSync(loadOverview);
const refreshCount = computed(() => activeItems.value.filter(canRefreshPrice).length);
const refreshHint = computed(() => refreshCount.value
  ? t('quotes.refreshScope', { count: refreshCount.value })
  : t('quotes.noEligible'));
const pricingMode = computed(() =>
  t(!linkedMarket.value ? 'holdings.liveCalc' : linkedMarket.value.autoSync ? 'market.daily' : 'quotes.market'),
);

const canBatch = computed(() => activeItems.value.some((item) => item.canEdit));

const totalBoughtActiveCents = computed(() =>
  activeItems.value.reduce((sum, item) => sum + item.summary.totalBoughtCents, 0),
);

const overallYieldPct = computed(() => {
  if (totalBoughtActiveCents.value <= 0) return null;
  const pct = (totals.value.totalGainCents / totalBoughtActiveCents.value) * 100;
  return formatRate(pct);
});

const attentionItems = computed(() => [
  ...maturingOrOverdue.value,
  ...staleValuation.value.filter(item => !item.summary.isMaturingSoonOrOverdue),
]);
const attentionCount = computed(() => attentionItems.value.length);

const typeDonutSegments = computed(() => holdingAllocation(activeItems.value));

const gainDirection = computed(() => {
  if (totals.value.totalGainCents > 0) return 'up';
  if (totals.value.totalGainCents < 0) return 'down';
  return 'neutral';
});

const isEmpty = computed(() => activeItems.value.length === 0 && settled.value.length === 0);

function institutionSharePct(group: HoldingInstitutionGroup): number {
  if (totals.value.totalMarketCents <= 0) return 0;
  return Math.round((group.subtotalMarketCents * 100) / totals.value.totalMarketCents);
}

function maturityBadgeText(item: EnrichedHolding): string {
  const days = item.summary.daysUntilMaturity;
  if (days === null) return '';
  if (days < 0) return t('holdings.maturityOverdue', { days: Math.abs(days) });
  if (days === 0) return t('holdings.maturityToday');
  return t('holdings.maturityInDays', { days });
}

function maskOrFormat(cents: number, signed = false): string {
  if (hideAmounts.value) return `${currencySymbol.value} ••••••`;
  return signed ? formatSignedProfit(cents) : formatMoney(cents);
}

</script>

<template>
  <section class="stack-lg">
    <header class="desktop-only page-header">
      <div>
        <p class="eyebrow">
          <span class="eyebrow-dot" /> {{ t('holdings.eyebrow') }} ·
          {{ demoAwareLabel(auth.family?.name) }}
        </p>
        <div class="pc-title-row">
          <h1 class="page-title">{{ t('holdings.title') }}</h1>
          <button
            type="button" class="privacy-toggle" :aria-label="t('common.toggleAmounts')"
            :aria-pressed="hideAmounts" @click="hideAmounts = !hideAmounts"
          >
            <EyeOff v-if="hideAmounts" :size="18" />
            <Eye v-else :size="18" />
          </button>
          <span class="pc-date-hint mono">
            {{ linkedMarket ? auth.today + ' · ' + pricingMode : t('holdings.dateHint', { date: auth.today }) }}
          </span>
        </div>
      </div>

      <div class="row-wrap">
        <RouterLink :to="listLink()" class="list-link">{{ t('holdings.listTitle') }} <ChevronRight :size="15" /></RouterLink>
        <template v-if="!isDemo">
          <el-button type="primary" @click="modals.openHoldingCreate()">
            <Plus :size="15" :stroke-width="2.2" class="btn-ico" />
            {{ t('holdings.addHolding') }}
          </el-button>
          <el-button v-if="canBatch" plain type="primary" :disabled="!!syncing" @click="batchOpen = true">
            <ListChecks :size="16" class="btn-ico" />
            {{ t('batch.title') }}
          </el-button>
          <RouterLink v-if="auth.isAdmin" to="/settings/institutions">
            <el-button plain type="primary">
              <Building2 :size="15" :stroke-width="1.75" class="btn-ico" />
              {{ t('holdings.manageInstitutions') }}
            </el-button>
          </RouterLink>
          <RouterLink v-if="auth.isAdmin" to="/settings#market-data">
            <el-button plain type="primary">
              <Settings2 :size="15" :stroke-width="1.75" class="btn-ico" />
              {{ t('market.title') }}
            </el-button>
          </RouterLink>
        </template>
      </div>
    </header>

    <div class="portfolio-toolbar">
      <MemberFilterBar
        v-model="memberId"
        :members="dict.members"
        :label="t('holdingCreate.ownerLabel')"
      />
      <el-tooltip v-if="!isDemo" :content="refreshHint" :disabled="loading || !!syncing" placement="bottom-end">
        <span class="refresh-control">
          <el-button
            type="primary" plain :icon="RefreshCw" :loading="!!syncing"
            :disabled="loading || batchOpen || !refreshCount"
            :aria-description="refreshHint" @click="refreshPortfolio(memberId)"
          >
            {{ t('quotes.refresh') }}
          </el-button>
        </span>
      </el-tooltip>
    </div>

    <!-- ==================== MOBILE H5 HERO ==================== -->
    <div class="mobile-only stack-md">
      <div class="hero-dark-card">
        <div class="row-between">
          <div class="hero-label-row">
            <RouterLink :to="listLink()">{{ t('holdings.h5MarketValue') }} ›</RouterLink>
            <button
              type="button"
              class="eye-btn"
              :aria-label="t('common.toggleAmounts')"
              :aria-pressed="hideAmounts"
              @click="hideAmounts = !hideAmounts"
            >
              <EyeOff v-if="hideAmounts" :size="15" :stroke-width="1.75" />
              <Eye v-else :size="15" :stroke-width="1.75" />
            </button>
          </div>
          <span class="hero-pill">{{ pricingMode }} · {{ auth.today }}</span>
        </div>

        <RouterLink :to="listLink()" class="hero-main-row">
          <span class="hero-amount mono">{{ maskOrFormat(totals.totalMarketCents) }}</span>
          <span
            v-if="overallYieldPct && !hideAmounts"
            class="hero-yield-chip mono"
            :class="`hero-gain-${gainDirection}`"
          >
            {{ t('holdings.yieldPrefix', { pct: overallYieldPct }) }}
          </span>
        </RouterLink>

        <div class="mobile-amounts">
          <RouterLink :to="listLink({ sort: 'bought' })" class="hero-dark-subpanel">
            <span class="subpanel-label">{{ t('holdings.totalBought') }}</span>
            <strong class="subpanel-value mono">
              {{ maskOrFormat(totalBoughtActiveCents) }}
            </strong>
          </RouterLink>
          <RouterLink :to="listLink({ sort: 'gain' })" class="hero-dark-subpanel">
            <span class="subpanel-label">{{ t('holdings.activeGain') }}</span>
            <strong class="subpanel-value mono" :class="`hero-gain-${gainDirection}`">
              {{ maskOrFormat(totals.totalGainCents, true) }}
            </strong>
          </RouterLink>
        </div>

        <div class="hero-footer row-between">
          <span class="hero-foot-left">
            <ShieldCheck :size="14" :stroke-width="1.75" />
            {{
              t('holdings.holdingSummary', {
                active: activeItems.length,
                settled: settled.length,
              })
            }}
          </span>
          <RouterLink :to="listLink({ alerts: '1' })" class="alert-link">
            <AlertTriangle :size="14" /> {{ t('holdings.kpiAlerts') }} ({{ attentionCount }}) ›
          </RouterLink>
        </div>
      </div>

      <div v-if="!isDemo" class="mobile-quick-actions">
        <el-button type="primary" round @click="modals.openHoldingCreate()">
          <Plus :size="15" :stroke-width="2.2" class="btn-ico" />
          {{ t('holdings.addHolding') }}
        </el-button>
        <el-button v-if="canBatch" plain type="primary" round :disabled="!!syncing" @click="batchOpen = true">
          <ListChecks :size="16" class="btn-ico" />
          {{ t('batch.title') }}
        </el-button>
        <RouterLink v-if="auth.isAdmin" to="/settings/institutions">
          <el-button plain type="primary" round>
            <Building2 :size="15" :stroke-width="1.75" class="btn-ico" />
            {{ t('holdings.manageInstitutions') }}
          </el-button>
        </RouterLink>
        <RouterLink v-if="auth.isAdmin" to="/settings#market-data">
          <el-button plain type="primary" round>
            <Settings2 :size="15" :stroke-width="1.75" class="btn-ico" />
            {{ t('market.title') }}
          </el-button>
        </RouterLink>
      </div>
    </div>

    <!-- ==================== DESKTOP KPI CARDS ==================== -->
    <div class="desktop-only stack-lg">
      <div class="metrics-grid-4">
        <RouterLink :to="listLink()" class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiMarketValue') }}</span>
            <span class="metric-icon metric-icon-blue">
              <Wallet :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :masked="hideAmounts" :cents="totals.totalMarketCents" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <el-tag size="small" effect="light" round>
              {{ t('holdings.activeCountTag', { count: activeItems.length }) }}
            </el-tag>
            <span class="mono">
              {{ t('investment.cost', { amount: maskOrFormat(totalBoughtActiveCents) }) }}
            </span>
          </div>
        </RouterLink>

        <RouterLink :to="listLink({ sort: 'gain' })" class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiGain') }}</span>
            <span class="metric-icon" :class="`badge-gain-${gainDirection}`">
              <TrendingDown v-if="gainDirection === 'down'" :size="16" :stroke-width="1.75" />
              <TrendingUp v-else :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :masked="hideAmounts" :cents="totals.totalGainCents" mode="holding-gain" class="metric-value" />
          <div class="metric-foot">
            <span v-if="overallYieldPct && !hideAmounts" class="badge mono" :class="`badge-gain-${gainDirection}`">
              {{ overallYieldPct }}
            </span>
            <span>
              {{ t(auth.preferences?.gainColor === 'green-up' ? 'preferences.greenUp' : 'preferences.redUp') }}
            </span>
          </div>
        </RouterLink>

        <RouterLink :to="listLink({ sort: 'bought' })" class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('investment.bought') }}</span>
            <span class="metric-icon">
              <Building2 :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :masked="hideAmounts" :cents="totalBoughtActiveCents" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <span>{{ t('holdings.instCount', { count: groups.length }) }}</span>
            <span>{{ t('holdings.settledCount', { count: settled.length }) }}</span>
          </div>
        </RouterLink>

        <RouterLink :to="listLink({ alerts: '1' })" class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiAlerts') }}</span>
            <span
              class="metric-icon"
              :class="attentionCount > 0 ? 'metric-icon-amber' : 'metric-icon-emerald'"
            >
              <AlertTriangle v-if="attentionCount > 0" :size="16" :stroke-width="1.75" />
              <CheckCircle2 v-else :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <div class="metric-value mono">{{ t('holdings.alertsUnit', { count: attentionCount }) }}</div>
          <div class="metric-foot">
            <el-tag
              size="small"
              effect="light"
              round
              :type="attentionCount > 0 ? 'warning' : 'success'"
            >
              {{ attentionCount > 0 ? t('holdings.alertsHint') : t('holdings.alertsOk') }}
            </el-tag>
          </div>
        </RouterLink>
      </div>
    </div>

    <el-alert
      v-if="loadError"
      type="error"
      :title="localizeMessage(loadError)"
      show-icon
      :closable="false"
    />

    <PerformancePanel
      v-if="!isEmpty"
      :holdings="allHoldings"
      :member-id="memberId"
      :today="auth.today"
      :hidden="hideAmounts"
    />

    <MarketUpdatePanel
      v-if="activeItems.length"
      :holdings="activeItems" :syncing="syncing" :disabled="batchOpen || loading" :hidden="hideAmounts"
      @retry-failed="retryFailed(memberId)" @refresh="refreshPrice" @saved="loadOverview"
    />

    <!-- ==================== ATTENTION BANNER ==================== -->
    <el-card v-if="attentionCount > 0" shadow="never" id="reminders" class="attention-card">
      <div class="stack-md">
        <div class="row-between">
          <div class="row-wrap">
            <AlertTriangle :size="17" :stroke-width="1.75" class="warn-icon" />
            <h2 class="section-title">{{ t('holdings.attentionTitle') }}</h2>
            <el-tag size="small" type="warning" effect="light" round>
              {{ t('holdings.alertsUnit', { count: attentionCount }) }}
            </el-tag>
          </div>
          <span class="field-hint">{{ t('holdings.attentionSub') }}</span>
        </div>

        <div class="attention-grid">
          <RouterLink
            v-for="item in attentionItems"
            :key="item.id"
            :to="{ path: '/holdings/' + item.id, query: { memberId: memberId || undefined } }"
            class="attention-item"
          >
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ demoAwareLabel(item.name) }}</strong>
                <el-tag
                  v-if="item.currency !== currencyCode"
                  size="small"
                  type="success"
                  effect="plain"
                  round
                  class="mono"
                >
                  {{ item.currency }}
                </el-tag>
                <el-tag v-if="item.summary.isMaturingSoonOrOverdue" size="small" type="warning" effect="light" round>
                  {{ maturityBadgeText(item) }}
                </el-tag>
                <el-tag v-if="item.summary.isValuationStale" size="small" type="info" effect="light" round>
                  <Clock :size="11" :stroke-width="1.75" class="tag-ico" />
                  {{ localizeMessage(MESSAGES.holdingValuationStaleBadge) }}
                </el-tag>
              </div>
              <span class="field-hint">
                {{ institutionLabel(item.institutionName) }}
                <template v-if="item.summary.isMaturingSoonOrOverdue">
                  · {{ t('holdings.dueLabel') }} <span class="mono">{{ item.maturityOn }}</span>
                </template>
                <template v-if="item.summary.isValuationStale">
                  · {{ t('holdings.lastUpdateLabel') }} <span class="mono">{{ item.summary.lastValueUpdatedOn }}</span>
                  {{ t('holdings.staleDays', { days: item.summary.daysSinceValuationUpdate }) }}
                </template>
              </span>
            </div>
            <AmountText :masked="hideAmounts" :cents="item.summary.currentMarketCents" mode="plain" class="mono-bold" />
          </RouterLink>
        </div>
      </div>
    </el-card>

    <!-- ==================== LOADING / EMPTY STATE ==================== -->
    <el-card v-if="loading && isEmpty" shadow="never">
      <el-skeleton :rows="5" animated />
    </el-card>

    <el-card v-else-if="isEmpty" shadow="never">
      <el-empty :description="t('holdings.empty')" :image-size="80">
        <el-button v-if="!isDemo" type="primary" @click="modals.openHoldingCreate()">
          <Plus :size="15" :stroke-width="2" class="btn-ico" />
          {{ t('holdings.addHolding') }}
        </el-button>
      </el-empty>
    </el-card>

    <!-- ==================== ANALYTICS ==================== -->
    <template v-else>
      <div class="analytics-grid">
        <el-card shadow="never">
          <div class="stack-md">
            <div class="row-between">
              <div>
                <h2 class="section-title">{{ t('holdings.instDistTitle') }}</h2>
                <p class="field-hint">{{ t('holdings.instDistSub') }}</p>
              </div>
              <el-tag size="small" effect="light" round>
                {{ t('holdings.instCountTag', { count: groups.length }) }}
              </el-tag>
            </div>

            <el-empty
              v-if="groups.length === 0"
              :description="t('holdings.noActiveInst')"
              :image-size="56"
            />

            <div v-else class="inst-bars">
              <div v-for="group in groups" :key="group.institutionId" class="inst-bar-row">
                <div class="row-between">
                  <div class="row-wrap">
                    <strong class="inst-bar-name">
                      {{ institutionLabel(group.institutionName) }}
                    </strong>
                    <el-tag size="small" type="info" effect="plain" round>
                      {{ t('holdings.itemsUnit', { count: group.items.length }) }}
                    </el-tag>
                  </div>
                  <div class="inst-bar-right">
                    <AmountText :masked="hideAmounts" :cents="group.subtotalMarketCents" mode="plain" class="mono-bold" />
                    <AmountText :masked="hideAmounts"
                      :cents="group.subtotalGainCents"
                      mode="holding-gain"
                      class="inst-bar-gain"
                    />
                    <span class="inst-bar-pct mono">{{ institutionSharePct(group) }}%</span>
                  </div>
                </div>
                <el-progress
                  :percentage="Math.max(3, institutionSharePct(group))"
                  :show-text="false"
                  :stroke-width="6"
                />
              </div>
            </div>
          </div>
        </el-card>

        <el-card shadow="never">
          <div class="stack-md">
            <div class="row-between">
              <h2 class="section-title">{{ t('holdings.typeDistTitle') }}</h2>
              <el-tag size="small" effect="light" round>{{ t('holdings.liveStockTag') }}</el-tag>
            </div>

            <DonutChart
              :masked="hideAmounts"
              :segments="typeDonutSegments"
              :center-label="t('holdings.totalProducts')"
              :center-value="t('holdings.itemsUnit', { count: activeItems.length })"
            />

            <div class="disclaimer-pill">
              <ShieldCheck :size="15" :stroke-width="1.75" class="disclaimer-icon" />
              <span>{{ t('investment.cashflow') }}</span>
            </div>
          </div>
        </el-card>
      </div>
    </template>

    <BatchValuationDialog
      v-if="!isDemo"
      v-model="batchOpen"
      :holdings="activeItems"
      :today="auth.today"
      :hidden="hideAmounts"
      @saved="loadOverview"
    />
  </section>
</template>

<style scoped>
.portfolio-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.portfolio-toolbar .member-filter { min-width: 0; }
.refresh-control { display: inline-flex; flex-shrink: 0; }
.refresh-control .el-button:disabled { pointer-events: none; }

@media (max-width: 600px) {
  .portfolio-toolbar .member-filter { gap: 0.35rem; }
  .portfolio-toolbar :deep(.el-check-tag) { padding-inline: 0.55rem; }
  .refresh-control .el-button { padding-inline: 9px; font-size: 13px; }
}

.btn-ico {
  margin-right: 4px;
}

.tag-ico {
  margin-right: 3px;
  vertical-align: -1px;
}

.hero-label-row {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}

.eye-btn {
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.72);
  padding: 2px;
  display: inline-flex;
}

.hero-pill {
  padding: 0.18rem 0.6rem;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.12);
  color: #e2e8f0;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 600;
}

.hero-main-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.hero-amount {
  font-size: 30px;
  line-height: 36px;
  font-weight: 700;
  letter-spacing: -0.025em;
}

.hero-yield-chip {
  padding: 0.2rem 0.55rem;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.12);
  font-size: 11px;
  color: #e2e8f0;
}

.subpanel-label {
  display: block;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.65);
  margin-bottom: 0.25rem;
}

.subpanel-value {
  font-size: 16px;
  font-weight: 600;
  color: #ffffff;
}

.hero-gain-up {
  color: var(--color-holding-gain-up-light);
}

.hero-gain-down {
  color: var(--color-holding-gain-down-light);
}

.hero-footer {
  padding-top: 0.65rem;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 11px;
  color: rgba(255, 255, 255, 0.68);
}

.hero-foot-left {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.hero-foot-date {
  opacity: 0.8;
}

.mobile-quick-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 130px), 1fr));
  gap: 0.55rem;
}

.mobile-quick-actions .el-button {
  width: 100%;
  margin: 0;
}

.attention-item .mono-bold {
  flex-shrink: 0;
  max-width: 50%;
}

.eyebrow-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: var(--color-accent);
  margin-right: 4px;
  vertical-align: middle;
}

.pc-title-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
}

.privacy-toggle {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: var(--color-muted);
  padding: 0.35rem;
}
.privacy-toggle:hover { color: var(--color-accent); }

.pc-date-hint {
  font-size: 12px;
  color: var(--color-muted);
}

.attention-card {
  border-color: var(--color-amber-border) !important;
  background: linear-gradient(180deg, #fffbeb 0%, #ffffff 48%);
}

.warn-icon {
  color: var(--color-amber);
}

.attention-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.65rem;
}

@media (min-width: 768px) {
  .attention-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.attention-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 0.9rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.attention-item:hover {
  border-color: var(--color-accent-bright);
}

.analytics-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1.1rem;
}

@media (min-width: 1024px) {
  .analytics-grid {
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    gap: 1.25rem;
  }
}

.inst-bars {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.inst-bar-row {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.inst-bar-name {
  font-size: 14px;
  color: var(--color-ink);
}

.inst-bar-right {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.65rem;
}

.inst-bar-gain {
  font-size: 12px;
  font-weight: 600;
}

.inst-bar-pct {
  font-size: 12px;
  color: var(--color-muted);
  min-width: 34px;
  text-align: right;
}

.mono-bold {
  font-size: 14px;
  font-weight: 700;
}

.disclaimer-pill {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.7rem 0.85rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-low);
  font-size: 12px;
  line-height: 18px;
  color: var(--color-ink-variant);
}

.disclaimer-icon {
  color: var(--color-accent);
  flex-shrink: 0;
  margin-top: 1px;
}

.attention-item, .inst-bar-row, .hero-amount, .subpanel-value { overflow-wrap: anywhere; }
.inst-bar-row .row-between, .metric-foot { flex-wrap: wrap; }
.list-link { display: inline-flex; align-items: center; font-weight: 600; font-size: 13px; color: var(--color-accent); }
.metric-card, .hero-main-row, .hero-dark-subpanel, .hero-label-row a, .alert-link { color: inherit; text-decoration: none; }
.metric-card:is(:hover, :focus-visible) { border-color: var(--color-accent); transform: translateY(-2px); }
.hero-dark-subpanel { flex: 1 0 auto; max-width: 100%; overflow-wrap: anywhere; }
.alert-link { display: flex; gap: 0.35rem; align-items: center; color: white; }
.hero-footer { flex-wrap: wrap; gap: 0.5rem; }
</style>
