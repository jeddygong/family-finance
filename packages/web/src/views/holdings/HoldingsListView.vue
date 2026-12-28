<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Plus,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next';
import {
  MESSAGES,
  getBackdatedBeforeValuationHint,
  validateNewHoldingEvent,
  type HoldingEventType,
  type HoldingType,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import {
  createHoldingEvent,
  fetchHoldingDetail,
  fetchHoldingsOverview,
  type EnrichedHolding,
  type EnrichedHoldingEvent,
  type HoldingInstitutionGroup,
} from '../../api/holdings';
import AmountText from '../../components/common/AmountText.vue';
import DonutChart from '../../components/common/DonutChart.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { isDemo } from '../../demo-mode';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import {
  demoAwareLabel,
  holdingEventLabel,
  holdingTypeLabel,
  institutionLabel,
  localizeMessage,
} from '../../i18n/domain';
import { holdingAllocation } from './allocation';
import { useAuthStore } from '../../stores/auth';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const modals = useModalsStore();
const ui = useUiStore();
const { t } = useI18n();
const {
  formatMoney,
  formatSignedProfit,
  currencySymbol,
  currencyCode,
  amountPlaceholder,
  amountInputMode,
} = useMoney();

const loading = ref(true);
const loadError = ref('');
const hideAmounts = ref(false);

const totals = ref({ totalMarketCents: 0, totalGainCents: 0 });
const maturingOrOverdue = ref<EnrichedHolding[]>([]);
const staleValuation = ref<EnrichedHolding[]>([]);
const groups = ref<HoldingInstitutionGroup[]>([]);
const settled = ref<EnrichedHolding[]>([]);

type FilterKey = 'all' | HoldingType | 'settled';
const activeFilter = ref<FilterKey>('all');

const activeItems = computed(() => groups.value.flatMap((group) => group.items));

const totalBoughtActiveCents = computed(() =>
  activeItems.value.reduce((sum, item) => sum + item.summary.totalBoughtCents, 0),
);

const overallYieldPct = computed(() => {
  if (totalBoughtActiveCents.value <= 0) return null;
  const pct = (totals.value.totalGainCents / totalBoughtActiveCents.value) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
});

const attentionCount = computed(
  () => maturingOrOverdue.value.length + staleValuation.value.length,
);

const typeDonutSegments = computed(() => holdingAllocation(activeItems.value));

const filterOptions = computed(() => [
  { label: t('holdings.filterAll', { count: activeItems.value.length }), value: 'all' },
  ...typeDonutSegments.value.map(({ key, label, count }) => ({
    label: `${label} (${count})`,
    value: key,
  })),
  { label: t('holdings.filterSettled', { count: settled.value.length }), value: 'settled' },
]);

const gainDirection = computed(() => {
  if (totals.value.totalGainCents > 0) return 'up';
  if (totals.value.totalGainCents < 0) return 'down';
  return 'neutral';
});

const filteredHoldings = computed(() => {
  if (activeFilter.value === 'settled') return settled.value;
  if (activeFilter.value === 'all') return activeItems.value;
  return activeItems.value.filter((item) => item.type === activeFilter.value);
});

const isEmpty = computed(() => activeItems.value.length === 0 && settled.value.length === 0);

function holdingPositionPct(item: EnrichedHolding): string {
  if (item.summary.status !== 'active' || totals.value.totalMarketCents <= 0) return '0.0%';
  return `${((item.summary.currentMarketCents / totals.value.totalMarketCents) * 100).toFixed(1)}%`;
}

function holdingPositionRatio(item: EnrichedHolding): number {
  if (item.summary.status !== 'active' || totals.value.totalMarketCents <= 0) return 0;
  return Math.min(
    100,
    Math.round((item.summary.currentMarketCents / totals.value.totalMarketCents) * 100),
  );
}

function holdingYieldPct(item: EnrichedHolding): string {
  if (item.summary.totalBoughtCents <= 0) return '0.00%';
  const pct = (item.summary.cumulativeGainCents / item.summary.totalBoughtCents) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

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

function disableFutureDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today;
}

// Quick Event Modal
const eventModalOpen = ref(false);
const eventTarget = ref<EnrichedHolding | null>(null);
const eventHistory = ref<EnrichedHoldingEvent[]>([]);
const eventSubmitting = ref(false);
const eventError = ref('');
const eventMutationId = ref(crypto.randomUUID());

const eventForm = reactive({
  type: 'buy_more' as Exclude<HoldingEventType, 'buy_initial'>,
  occurredOn: auth.today,
  amount: '',
});

const eventTypeOptions = computed(() => [
  { label: holdingEventLabel('buy_more'), value: 'buy_more' },
  { label: holdingEventLabel('valuation'), value: 'valuation' },
  { label: holdingEventLabel('redeem_part'), value: 'redeem_part' },
  { label: holdingEventLabel('redeem_all'), value: 'redeem_all' },
]);

const eventBackdatedHint = computed(() => {
  if (!eventModalOpen.value || !eventForm.occurredOn) return '';
  const hint = getBackdatedBeforeValuationHint(
    eventForm.occurredOn,
    eventHistory.value.map((item) => ({ ...item, deletedAt: null })),
  );
  return hint ? localizeMessage(hint) : '';
});

async function openQuickEvent(
  item: EnrichedHolding,
  type: Exclude<HoldingEventType, 'buy_initial'>,
) {
  eventTarget.value = item;
  eventForm.type = type;
  eventForm.occurredOn = auth.today;
  eventForm.amount = '';
  eventError.value = '';
  eventMutationId.value = crypto.randomUUID();
  eventHistory.value = [];
  eventModalOpen.value = true;
  try {
    const detail = await fetchHoldingDetail(item.id);
    eventHistory.value = detail.events;
  } catch {
    // Backend validation still enforces full event sequence on submit
  }
}

async function handleSaveQuickEvent() {
  if (!eventTarget.value) return;
  eventError.value = '';

  if (eventHistory.value.length > 0) {
    const errs = validateNewHoldingEvent({
      holding: eventTarget.value,
      existingEvents: eventHistory.value.map((item) => ({ ...item, deletedAt: null })),
      draft: {
        type: eventForm.type,
        occurredOn: eventForm.occurredOn,
        amount: eventForm.amount,
      },
      today: auth.today,
      currency: currencyCode.value,
    });
    if (errs.length > 0) {
      eventError.value = errs[0]?.message ?? t('common.checkInput');
      return;
    }
  }

  eventSubmitting.value = true;
  try {
    await createHoldingEvent(eventTarget.value.id, {
      id: eventMutationId.value,
      type: eventForm.type,
      occurredOn: eventForm.occurredOn,
      amount: eventForm.amount,
    });
    eventMutationId.value = crypto.randomUUID();
    eventModalOpen.value = false;
    ui.showToast(MESSAGES.savedToast, 'success');
    await loadOverview();
  } catch (error) {
    eventError.value =
      error instanceof ApiError
        ? error.status === 401
          ? MESSAGES.sessionExpiredOnSave
          : error.message
        : MESSAGES.networkSaveFailed;
  } finally {
    eventSubmitting.value = false;
  }
}

async function loadOverview() {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await fetchHoldingsOverview();
    auth.setToday(res.today);
    totals.value = res.totals;
    maturingOrOverdue.value = res.attention.maturingOrOverdue;
    staleValuation.value = res.attention.staleValuation;
    groups.value = res.groups;
    settled.value = res.settled;
    if (!filterOptions.value.some(({ value }) => value === activeFilter.value)) {
      activeFilter.value = 'all';
    }
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : t('holdings.loadError');
  } finally {
    loading.value = false;
  }
}

watch(
  () => modals.holdingsVersion,
  () => {
    void loadOverview();
  },
);

onMounted(() => {
  void loadOverview();
});
</script>

<template>
  <section class="stack-lg">
    <!-- ==================== MOBILE H5 HERO ==================== -->
    <div class="mobile-only stack-md">
      <div class="hero-dark-card">
        <div class="row-between">
          <div class="hero-label-row">
            <span>{{ t('holdings.h5MarketValue') }}</span>
            <button
              type="button"
              class="eye-btn"
              :aria-label="t('common.toggleAmounts')"
              @click="hideAmounts = !hideAmounts"
            >
              <EyeOff v-if="hideAmounts" :size="15" :stroke-width="1.75" />
              <Eye v-else :size="15" :stroke-width="1.75" />
            </button>
          </div>
          <span class="hero-pill">{{ t('holdings.liveCalc') }}</span>
        </div>

        <div class="hero-main-row">
          <span class="hero-amount mono">{{ maskOrFormat(totals.totalMarketCents) }}</span>
          <span
            v-if="overallYieldPct"
            class="hero-yield-chip mono"
            :class="`hero-gain-${gainDirection}`"
          >
            {{ t('holdings.yieldPrefix', { pct: overallYieldPct }) }}
          </span>
        </div>

        <div class="mobile-amounts">
          <div class="hero-dark-subpanel">
            <span class="subpanel-label">{{ t('holdings.totalBought') }}</span>
            <strong class="subpanel-value mono">
              {{ maskOrFormat(totalBoughtActiveCents) }}
            </strong>
          </div>
          <div class="hero-dark-subpanel">
            <span class="subpanel-label">{{ t('holdings.activeGain') }}</span>
            <strong class="subpanel-value mono" :class="`hero-gain-${gainDirection}`">
              {{ maskOrFormat(totals.totalGainCents, true) }}
            </strong>
          </div>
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
          <span class="mono hero-foot-date">{{ auth.today }}</span>
        </div>
      </div>

      <div v-if="!isDemo" class="mobile-quick-actions">
        <el-button type="primary" round @click="modals.openHoldingCreate()">
          <Plus :size="15" :stroke-width="2.2" class="btn-ico" />
          {{ t('holdings.addHolding') }}
        </el-button>
        <RouterLink v-if="auth.isAdmin" to="/settings/institutions">
          <el-button plain type="primary" round>
            <Building2 :size="15" :stroke-width="1.75" class="btn-ico" />
            {{ t('holdings.manageInstitutions') }}
          </el-button>
        </RouterLink>
      </div>
    </div>

    <!-- ==================== DESKTOP PC HEADER & 4 KPI CARDS ==================== -->
    <div class="desktop-only stack-lg">
      <header class="page-header">
        <div>
          <p class="eyebrow">
            <span class="eyebrow-dot" /> {{ t('holdings.eyebrow') }} ·
            {{ demoAwareLabel(auth.family?.name) }}
          </p>
          <div class="pc-title-row">
            <h1 class="page-title">{{ t('holdings.title') }}</h1>
            <span class="pc-date-hint mono">{{ t('holdings.dateHint', { date: auth.today }) }}</span>
          </div>
        </div>

        <div v-if="!isDemo" class="row-wrap">
          <el-button type="primary" @click="modals.openHoldingCreate()">
            <Plus :size="15" :stroke-width="2.2" class="btn-ico" />
            {{ t('holdings.addHolding') }}
          </el-button>
          <RouterLink v-if="auth.isAdmin" to="/settings/institutions">
            <el-button plain type="primary">
              <Building2 :size="15" :stroke-width="1.75" class="btn-ico" />
              {{ t('holdings.manageInstitutions') }}
            </el-button>
          </RouterLink>
        </div>
      </header>

      <div class="metrics-grid-4">
        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiMarketValue') }}</span>
            <span class="metric-icon metric-icon-blue">
              <Wallet :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :cents="totals.totalMarketCents" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <el-tag size="small" effect="light" round>
              {{ t('holdings.activeCountTag', { count: activeItems.length }) }}
            </el-tag>
            <span class="mono">
              {{ t('holdings.costPrefix', { amount: formatMoney(totalBoughtActiveCents) }) }}
            </span>
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiGain') }}</span>
            <span class="metric-icon" :class="`badge-gain-${gainDirection}`">
              <TrendingDown v-if="gainDirection === 'down'" :size="16" :stroke-width="1.75" />
              <TrendingUp v-else :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :cents="totals.totalGainCents" mode="holding-gain" class="metric-value" />
          <div class="metric-foot">
            <span v-if="overallYieldPct" class="badge mono" :class="`badge-gain-${gainDirection}`">
              {{ overallYieldPct }}
            </span>
            <span>
              {{ t(auth.preferences?.gainColor === 'green-up' ? 'preferences.greenUp' : 'preferences.redUp') }}
            </span>
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">{{ t('holdings.kpiCost') }}</span>
            <span class="metric-icon">
              <Building2 :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :cents="totalBoughtActiveCents" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <span>{{ t('holdings.instCount', { count: groups.length }) }}</span>
            <span>{{ t('holdings.settledCount', { count: settled.length }) }}</span>
          </div>
        </div>

        <div class="metric-card">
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
        </div>
      </div>
    </div>

    <el-alert
      v-if="loadError"
      type="error"
      :title="localizeMessage(loadError)"
      show-icon
      :closable="false"
    />

    <!-- ==================== ATTENTION BANNER ==================== -->
    <el-card v-if="attentionCount > 0" shadow="never" class="attention-card">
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
            v-for="item in maturingOrOverdue"
            :key="`mat-${item.id}`"
            :to="`/holdings/${item.id}`"
            class="attention-item"
          >
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ demoAwareLabel(item.name) }}</strong>
                <el-tag size="small" type="warning" effect="light" round>
                  {{ maturityBadgeText(item) }}
                </el-tag>
              </div>
              <span class="field-hint">
                {{ institutionLabel(item.institutionName) }} · {{ t('holdings.dueLabel') }}
                <span class="mono">{{ item.maturityOn }}</span>
              </span>
            </div>
            <AmountText :cents="item.summary.currentMarketCents" mode="plain" class="mono-bold" />
          </RouterLink>

          <RouterLink
            v-for="item in staleValuation"
            :key="`stale-${item.id}`"
            :to="`/holdings/${item.id}`"
            class="attention-item"
          >
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ demoAwareLabel(item.name) }}</strong>
                <el-tag size="small" type="info" effect="light" round>
                  <Clock :size="11" :stroke-width="1.75" class="tag-ico" />
                  {{ localizeMessage(MESSAGES.holdingValuationStaleBadge) }}
                </el-tag>
              </div>
              <span class="field-hint">
                {{ institutionLabel(item.institutionName) }} · {{ t('holdings.lastUpdateLabel') }}
                <span class="mono">{{ item.summary.lastValueUpdatedOn }}</span>
                {{ t('holdings.staleDays', { days: item.summary.daysSinceValuationUpdate }) }}
              </span>
            </div>
            <AmountText :cents="item.summary.currentMarketCents" mode="plain" class="mono-bold" />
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

    <!-- ==================== ANALYTICS ROW + TABLE / MOBILE CARDS ==================== -->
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
                    <AmountText :cents="group.subtotalMarketCents" mode="plain" class="mono-bold" />
                    <AmountText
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
              :segments="typeDonutSegments"
              :center-label="t('holdings.totalProducts')"
              :center-value="t('holdings.itemsUnit', { count: activeItems.length })"
            />

            <div class="disclaimer-pill">
              <ShieldCheck :size="15" :stroke-width="1.75" class="disclaimer-icon" />
              <span>{{ t('holdings.disclaimer') }}</span>
            </div>
          </div>
        </el-card>
      </div>

      <!-- PC High-Density Element Plus Table -->
      <el-card shadow="never" class="desktop-only">
        <div class="stack-md">
          <div class="row-between">
            <div class="row-wrap">
              <h2 class="section-title">{{ t('holdings.listTitle') }}</h2>
              <el-tag size="small" type="info" effect="plain" round>
                {{ t('holdings.totalRecords', { count: filteredHoldings.length }) }}
              </el-tag>
            </div>

            <el-select
              v-model="activeFilter"
              :aria-label="t('holdings.colType')"
              style="width: 230px"
            >
              <el-option
                v-for="option in filterOptions"
                :key="option.value"
                :value="option.value"
                :label="option.label"
              />
            </el-select>
          </div>

          <el-empty
            v-if="filteredHoldings.length === 0"
            :description="t('holdings.emptyFilter')"
            :image-size="60"
          />

          <el-table v-else :data="filteredHoldings" class="holdings-table">
            <el-table-column :label="t('holdings.colNameInst')" min-width="175">
              <template #default="{ row }">
                <RouterLink :to="`/holdings/${row.id}`" class="table-name-link">
                  <span class="row-wrap">
                    <strong>{{ demoAwareLabel(row.name) }}</strong>
                    <el-tag size="small" effect="light" round>
                      {{ holdingTypeLabel(row.type as HoldingType) }}
                    </el-tag>
                  </span>
                  <span class="table-sub">
                    {{ institutionLabel(row.institutionName) }} ·
                    {{ demoAwareLabel(row.ownerNickname) }}
                    <template v-if="row.ownerStatus === 'removed'">
                      {{ t('common.removedSuffix') }}
                    </template>
                  </span>
                </RouterLink>
              </template>
            </el-table-column>

            <el-table-column :label="t('holdings.colMarket')" align="right" width="140">
              <template #default="{ row }">
                <AmountText :cents="row.summary.currentMarketCents" mode="plain" class="table-amt" />
              </template>
            </el-table-column>

            <el-table-column :label="t('holdings.colBought')" align="right" width="134">
              <template #default="{ row }">
                <AmountText
                  :cents="row.summary.totalBoughtCents"
                  mode="plain"
                  class="table-sub-amt"
                />
              </template>
            </el-table-column>

            <el-table-column :label="t('holdings.colGain')" align="right" width="148">
              <template #default="{ row }">
                <div class="gain-cell">
                  <AmountText
                    :cents="row.summary.cumulativeGainCents"
                    mode="holding-gain"
                    class="table-amt"
                  />
                  <span class="gain-pct mono">{{ holdingYieldPct(row as EnrichedHolding) }}</span>
                </div>
              </template>
            </el-table-column>

            <el-table-column :label="t('holdings.colWeight')" width="76" align="center">
              <template #default="{ row }">
                <div v-if="row.summary.status === 'active'" class="pos-cell">
                  <el-progress
                    :percentage="holdingPositionRatio(row as EnrichedHolding)"
                    :show-text="false"
                    :stroke-width="6"
                    style="width: 58px"
                  />
                  <span class="mono pos-pct">{{ holdingPositionPct(row as EnrichedHolding) }}</span>
                </div>
                <el-tag v-else size="small" type="info" effect="plain" round>
                  {{ t('holdings.statusSettled') }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column :label="t('holdings.colTermUpdate')" width="154">
              <template #default="{ row }">
                <div class="stack-xs">
                  <span v-if="row.summary.status === 'settled'" class="mono table-sub">
                    {{ t('holdings.settledOn', { date: row.summary.settledOn ?? '' }) }}
                  </span>
                  <span v-else-if="row.maturityOn" class="mono table-maturity">
                    {{ t('holdings.dueOn', { date: row.maturityOn }) }}
                  </span>
                  <span v-else class="table-sub">{{ t('holdings.flexibleTerm') }}</span>
                  <span
                    class="mono table-sub"
                    :class="{ 'stale-text': row.summary.isValuationStale }"
                  >
                    {{ t('holdings.updatedOn', { date: row.summary.lastValueUpdatedOn }) }}
                  </span>
                </div>
              </template>
            </el-table-column>

            <el-table-column :label="t('common.actions')" align="center" width="185" fixed="right">
              <template #default="{ row }">
                <div class="table-actions">
                  <template v-if="row.canEdit && row.summary.status === 'active'">
                    <el-button
                      size="small"
                      link
                      type="primary"
                      @click="openQuickEvent(row as EnrichedHolding, 'buy_more')"
                    >
                      {{ t('holdings.actBuyMore') }}
                    </el-button>
                    <el-button
                      size="small"
                      link
                      @click="openQuickEvent(row as EnrichedHolding, 'valuation')"
                    >
                      {{ t('holdings.actValuation') }}
                    </el-button>
                    <el-button
                      size="small"
                      link
                      @click="openQuickEvent(row as EnrichedHolding, 'redeem_part')"
                    >
                      {{ t('holdings.actRedeem') }}
                    </el-button>
                  </template>
                  <RouterLink :to="`/holdings/${row.id}`">
                    <el-button size="small" link>{{ t('holdings.actDetail') }}</el-button>
                  </RouterLink>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-card>

      <!-- Mobile H5 Holdings Cards -->
      <section class="mobile-only stack-md">
        <div class="row-between">
          <div class="row-wrap">
            <h2 class="section-title">{{ t('holdings.h5ListTitle') }}</h2>
            <span class="field-hint">
              {{ t('holdings.h5ListCount', { count: filteredHoldings.length }) }}
            </span>
          </div>
          <el-button
            v-if="!isDemo"
            type="primary"
            size="small"
            round
            @click="modals.openHoldingCreate()"
          >
            <Plus :size="14" :stroke-width="2.2" class="btn-ico" />
            {{ t('holdings.addHolding') }}
          </el-button>
        </div>

        <div class="h5-filter-scroll">
          <el-check-tag
            v-for="opt in filterOptions"
            :key="opt.value"
            :checked="activeFilter === opt.value"
            @change="activeFilter = opt.value as FilterKey"
          >
            {{ opt.label }}
          </el-check-tag>
        </div>

        <el-card v-if="filteredHoldings.length === 0" shadow="never">
          <el-empty :description="t('holdings.emptyFilter')" :image-size="56" />
        </el-card>

        <div v-else class="stack-md">
          <el-card v-for="item in filteredHoldings" :key="item.id" shadow="never">
            <div class="h5-holding-card">
              <div class="row-between">
                <RouterLink :to="`/holdings/${item.id}`" class="h5-holding-title">
                  <strong>{{ demoAwareLabel(item.name) }}</strong>
                  <el-tag size="small" effect="light" round>
                    {{ holdingTypeLabel(item.type) }}
                  </el-tag>
                </RouterLink>
                <el-tag
                  v-if="item.summary.status === 'active'"
                  size="small"
                  type="info"
                  effect="plain"
                  round
                  class="mono"
                >
                  {{ t('holdings.h5Weight', { pct: holdingPositionPct(item) }) }}
                </el-tag>
                <el-tag v-else size="small" type="info" effect="plain" round>
                  {{ t('holdings.statusSettled') }}
                </el-tag>
              </div>

              <div class="h5-holding-meta">
                <span>
                  {{ institutionLabel(item.institutionName) }} ·
                  {{ demoAwareLabel(item.ownerNickname) }}
                </span>
                <span v-if="item.maturityOn" class="mono">
                  {{ t('holdings.dueOn', { date: item.maturityOn }) }}
                </span>
              </div>

              <div class="mobile-amounts h5-metrics-strip">
                <div class="stack-xs">
                  <span class="strip-label">{{ t('holdings.colMarket') }}</span>
                  <AmountText
                    :cents="item.summary.currentMarketCents"
                    mode="plain"
                    class="strip-val"
                  />
                </div>
                <div class="stack-xs">
                  <span class="strip-label">{{ t('holdings.colBought') }}</span>
                  <AmountText
                    :cents="item.summary.totalBoughtCents"
                    mode="plain"
                    class="strip-val"
                  />
                </div>
                <div class="stack-xs text-right">
                  <span class="strip-label">{{ t('holdings.colGain') }}</span>
                  <AmountText
                    :cents="item.summary.cumulativeGainCents"
                    mode="holding-gain"
                    class="strip-val"
                  />
                </div>
              </div>

              <div class="row-between h5-card-foot">
                <span class="field-hint mono">
                  {{
                    item.summary.status === 'settled'
                      ? t('holdings.settledOn', { date: item.summary.settledOn ?? '' })
                      : t('holdings.updatedOn', { date: item.summary.lastValueUpdatedOn })
                  }}
                </span>
                <div class="row-wrap">
                  <template v-if="item.canEdit && item.summary.status === 'active'">
                    <el-button
                      size="small"
                      plain
                      @click="openQuickEvent(item, 'redeem_part')"
                    >
                      {{ t('holdings.actRedeem') }}
                    </el-button>
                    <el-button
                      size="small"
                      type="primary"
                      @click="openQuickEvent(item, 'buy_more')"
                    >
                      {{ t('holdings.actBuyMore') }}
                    </el-button>
                  </template>
                  <RouterLink v-else :to="`/holdings/${item.id}`">
                    <el-button size="small" plain>{{ t('holdings.h5ViewDetail') }}</el-button>
                  </RouterLink>
                </div>
              </div>
            </div>
          </el-card>
        </div>
      </section>
    </template>

    <!-- ==================== QUICK EVENT EL-DIALOG ==================== -->
    <el-dialog
      v-model="eventModalOpen"
      width="500px"
      align-center
      destroy-on-close
      class="responsive-dialog"
    >
      <template #header>
        <div v-if="eventTarget">
          <h3 class="section-title event-title">{{ demoAwareLabel(eventTarget.name) }}</h3>
          <p class="field-hint">
            {{
              t('holdings.quickEventCurrent', {
                amount: formatMoney(eventTarget.summary.currentMarketCents),
              })
            }}
          </p>
        </div>
      </template>

      <div v-if="eventTarget" class="stack-md">
        <el-select v-model="eventForm.type" :aria-label="t('holdingDetail.colEventType')">
          <el-option
            v-for="option in eventTypeOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>

        <FieldErrors :summary="eventError" />

        <el-form label-position="top" @submit.prevent="handleSaveQuickEvent">
          <el-form-item :label="t('holdings.eventDate')" required>
            <el-date-picker
              v-model="eventForm.occurredOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableFutureDate"
            />
          </el-form-item>

          <el-alert
            v-if="eventBackdatedHint"
            type="warning"
            :title="eventBackdatedHint"
            show-icon
            :closable="false"
            style="margin-bottom: 14px"
          />

          <el-form-item
            :label="
              eventForm.type === 'valuation'
                ? t('holdings.valuationAmountLabel')
                : eventForm.type === 'buy_more'
                  ? t('holdings.buyMoreAmountLabel')
                  : t('holdings.redeemAmountLabel')
            "
            required
          >
            <el-input
              v-model="eventForm.amount"
              :inputmode="amountInputMode"
              :placeholder="amountPlaceholder"
              class="mono"
            >
              <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
            </el-input>
          </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <div class="row-between row-wrap">
          <el-button
            v-if="eventTarget"
            link
            type="primary"
            @click="eventModalOpen = false; router.push(`/holdings/${eventTarget.id}`)"
          >
            {{ t('holdings.goToDetail') }}
          </el-button>
          <div class="row-wrap">
            <el-button @click="eventModalOpen = false">{{ t('common.cancel') }}</el-button>
            <el-button type="primary" :loading="eventSubmitting" @click="handleSaveQuickEvent">
              {{ t('common.confirmSave') }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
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
  display: flex;
  gap: 0.55rem;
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
  align-items: baseline;
  gap: 0.85rem;
  flex-wrap: wrap;
}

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

.holdings-table :deep(.cell) {
  padding-inline: 8px;
}

.table-name-link {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.table-name-link strong {
  color: var(--color-ink);
  font-size: 14px;
}

.table-name-link:hover strong {
  color: var(--color-accent);
}

.table-sub {
  font-size: 12px;
  color: var(--color-muted);
}

.table-maturity {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink);
}

.stale-text {
  color: var(--color-amber);
}

.table-amt {
  font-size: 13px;
  font-weight: 700;
}

.table-sub-amt {
  font-size: 12px;
  color: var(--color-ink-variant);
}

.gain-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.1rem;
}

.gain-pct {
  font-size: 11px;
  color: var(--color-muted);
}

.pos-cell {
  display: inline-flex;
  flex-direction: column-reverse;
  align-items: center;
  gap: 0.2rem;
}

.pos-pct {
  font-size: 11px;
  color: var(--color-muted);
}

.table-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.table-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.attention-item,
.table-name-link,
.event-title,
.h5-holding-card,
.inst-bar-row,
.hero-amount,
.subpanel-value {
  overflow-wrap: anywhere;
}

.inst-bar-row .row-between,
.h5-holding-card .row-between,
.metric-foot,
.mobile-quick-actions {
  flex-wrap: wrap;
}

.h5-filter-scroll .el-check-tag {
  flex-shrink: 0;
}

.h5-filter-scroll {
  display: flex;
  gap: 0.45rem;
  overflow-x: auto;
  padding-bottom: 0.15rem;
}

.h5-holding-card {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.h5-holding-title {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
  font-size: 15px;
  color: var(--color-ink);
}

.h5-holding-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  justify-content: space-between;
  font-size: 12px;
  color: var(--color-muted);
}

.h5-metrics-strip {
  padding: 0.7rem 0.75rem;
  border-radius: var(--radius-md);
  background: var(--color-canvas);
}

@media (max-width: 520px) {
  .h5-metrics-strip > .stack-xs {
    flex-basis: 100%;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }
}

.strip-label {
  font-size: 11px;
  color: var(--color-muted);
}

.strip-val {
  font-size: 14px;
  font-weight: 700;
}

.h5-card-foot {
  padding-top: 0.25rem;
}
</style>
