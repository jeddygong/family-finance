<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Eye, EyeOff, RotateCcw } from 'lucide-vue-next';
import { sumActiveHoldingsOverview, type HoldingEventType, type HoldingType } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { isDemo } from '../../demo-mode';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import { demoAwareLabel, holdingTypeLabel, institutionLabel, localizeMessage } from '../../i18n/domain';
import AmountText from '../../components/common/AmountText.vue';
import HoldingEventDialog from '../../components/business/HoldingEventDialog.vue';
import HoldingGain from './HoldingGain.vue';
import DailyGainDialog from './DailyGainDialog.vue';
import MarketLabel from './MarketLabel.vue';
import { useHoldingsOverview } from './useHoldingsOverview';
import { filterPositions, productTypes } from './holdingFilters';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const { t } = useI18n();
const { currencyCode, formatUsd } = useMoney();
const dailyTarget = ref<EnrichedHolding | null>(null);
const { allHoldings, activeItems, loading, loadError, hideAmounts, loadOverview } =
  useHoldingsOverview(() => eventModalOpen.value || !!dailyTarget.value);

function filterParam(key: string, fallback = '') {
  return computed({
    get: () => {
      const value = route.query[key];
      return typeof value === 'string' ? value : fallback;
    },
    set: (value: string) => {
      void router.replace({ query: { ...route.query, [key]: value && value !== fallback ? value : undefined } });
    },
  });
}
const status = computed(() => {
  const value = route.query.status;
  return value === 'settled' || value === 'added' ? value : 'active';
});
// Older reminder links used status=attention. Keep them usable alongside the new filter.
const alertsOnly = computed(() => status.value !== 'settled' &&
  (route.query.alerts === '1' || route.query.status === 'attention'));
function setStatus(value: string, alerts: boolean) {
  void router.replace({ query: {
    ...route.query,
    status: value === 'active' ? undefined : value,
    alerts: value !== 'settled' && alerts ? '1' : undefined,
  } });
}
const owner = filterParam('owner');
const type = filterParam('type');
const institution = filterParam('institution');
const owners = computed(() => new Map(dict.members.map(member => [
  member.id, demoAwareLabel(member.nickname) + (member.status === 'removed' ? t('common.removedSuffix') : ''),
])));
const totals = computed(() => sumActiveHoldingsOverview(activeItems.value
  .filter(item => !owner.value || item.ownerUserId === owner.value)
  .map(item => item.summary)));
const institutions = computed(() => new Map(allHoldings.value.map(item => [
  item.institutionId, institutionLabel(item.institutionName),
])));
const types = computed(() => productTypes(currencyCode.value));
const filteredHoldings = computed(() => filterPositions(allHoldings.value, {
  status: status.value, alertsOnly: alertsOnly.value, owner: owner.value, type: type.value, institution: institution.value,
  sort: String(route.query.sort ?? 'market'),
}));
function detailLink(id: string) {
  return { name: 'holding-detail', params: { id }, query: { ...route.query, from: 'list' } };
}
function resetFilters() {
  void router.replace({ name: 'holdings-list', query: { sort: route.query.sort } });
}
function openValuation() {
  if (dailyTarget.value) openQuickEvent(dailyTarget.value, 'valuation');
  dailyTarget.value = null;
}

type QuickEvent = Exclude<HoldingEventType, 'buy_initial'>;
const eventModalOpen = ref(false);
const eventTarget = ref<EnrichedHolding | null>(null);
const eventType = ref<QuickEvent>('valuation');

function openQuickEvent(item: EnrichedHolding, type: QuickEvent) {
  eventTarget.value = item;
  eventType.value = type;
  eventModalOpen.value = true;
}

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

const gainColumns = [
  { label: 'performance.daily', cents: 'dailyGainCents', rate: 'dailyReturnPct' },
  { label: 'holdings.colGain', cents: 'cumulativeGainCents', rate: 'cumulativeReturnPct' },
] as const;

const dailyHint = computed(() =>
  filteredHoldings.value.some(({ summary }) =>
    summary.status === 'active' && summary.dailyGainCents == null)
    ? t('performance.dailyMissing', { date: auth.today })
    : '',
);

</script>

<template>
  <section class="stack-md positions">
    <header class="page-header">
      <div class="row-wrap list-heading">
        <RouterLink :to="{ path: '/holdings', query: { memberId: owner || undefined } }" class="back-link">
          <ArrowLeft :size="16" /> {{ t('nav.holdings') }}
        </RouterLink>
        <h1 class="page-title">{{ t('holdings.listTitle') }}</h1>
        <el-tag class="count" round type="info" effect="plain">{{ t('holdings.totalRecords', { count: filteredHoldings.length }) }}</el-tag>
        <el-button text circle :aria-label="t('common.toggleAmounts')" @click="hideAmounts = !hideAmounts">
          <EyeOff v-if="hideAmounts" :size="17" /><Eye v-else :size="17" />
        </el-button>
      </div>
    </header>
    <el-alert v-if="loadError" type="error" :title="localizeMessage(loadError)" :closable="false" show-icon />
    <el-card shadow="never" class="filter-card">
      <div class="filters">
        <label>
          {{ t('holdingCreate.ownerLabel') }}
          <el-select v-model="owner" :aria-label="t('holdingCreate.ownerLabel')" :empty-values="[null, undefined]">
            <el-option value="" :label="t('common.all')" />
            <el-option v-for="[id, name] in owners" :key="id" :value="id" :label="name" />
          </el-select>
        </label>
        <label>
          {{ t('holdingCreate.typeLabel') }}
          <el-select v-model="type" :aria-label="t('holdingCreate.typeLabel')" :empty-values="[null, undefined]">
            <el-option value="" :label="t('common.all')" />
            <el-option v-for="key in types" :key="key" :value="key" :label="holdingTypeLabel(key)" />
          </el-select>
        </label>
        <label>
          {{ t('holdingCreate.instLabel') }}
          <el-select v-model="institution" :aria-label="t('holdingCreate.instLabel')" :empty-values="[null, undefined]">
            <el-option value="" :label="t('common.all')" />
            <el-option v-for="[id, name] in institutions" :key="id" :value="id" :label="name" />
          </el-select>
        </label>
        <label>
          {{ t('positions.status') }}
          <el-select :model-value="status" :aria-label="t('positions.status')" @change="setStatus($event, alertsOnly)">
            <el-option value="active" :label="t('holdings.statusActive')" />
            <el-option value="settled" :label="t('positions.redeemed')" />
            <el-option value="added" :label="t('positions.added')" />
          </el-select>
        </label>
        <div class="filter-actions">
          <el-checkbox
            :model-value="alertsOnly" :disabled="status === 'settled'"
            @change="setStatus(status, Boolean($event))"
          >{{ t('positions.alerts') }}</el-checkbox>
          <el-button text type="primary" @click="resetFilters">
            <RotateCcw :size="14" /> {{ t('positions.reset') }}
          </el-button>
        </div>
      </div>
    </el-card>
    <el-skeleton v-if="loading && !allHoldings.length" :rows="6" animated />
    <el-empty v-else-if="!filteredHoldings.length && !loadError" :description="t('holdings.emptyFilter')" />
    <template v-else-if="filteredHoldings.length">
      <el-card shadow="never" class="portfolio-table">
        <el-table :data="filteredHoldings" row-key="id" class="holdings-table">
          <el-table-column :label="t('holdingCreate.nameLabel')" min-width="140">
            <template #default="{ row }">
              <RouterLink :to="detailLink(row.id)" class="table-name-link">
                <span class="row-wrap">
                  <strong>{{ demoAwareLabel(row.name) }}</strong>
                  <el-tag size="small" effect="light" round>
                    {{ holdingTypeLabel(row.type as HoldingType) }}
                  </el-tag>
                </span>
                <span v-if="row.summary.usdMarketCents != null && !hideAmounts" class="table-sub mono">
                  {{ formatUsd(row.summary.usdMarketCents) }} × {{ row.summary.lastUsdCnyRate }}
                </span>
                <span v-if="row.symbol" class="table-sub mono">
                  {{ [row.symbol, row.exchange].filter(Boolean).join(' · ') }}
                </span>
              </RouterLink>
            </template>
          </el-table-column>

          <el-table-column :label="t('holdingCreate.ownerLabel')" min-width="62">
            <template #default="{ row }">{{ owners.get(row.ownerUserId) }}</template>
          </el-table-column>
          <el-table-column :label="t('holdingCreate.instLabel')" min-width="74">
            <template #default="{ row }">{{ institutions.get(row.institutionId) }}</template>
          </el-table-column>
          <el-table-column :label="t('holdings.colMarket')" align="right" min-width="98">
            <template #default="{ row }">
              <AmountText :masked="hideAmounts" :cents="row.summary.currentMarketCents" mode="plain" class="table-amt" />
            </template>
          </el-table-column>

          <el-table-column :label="t('holdings.colBought')" align="right" min-width="98">
            <template #default="{ row }">
              <AmountText :masked="hideAmounts"
                :cents="row.summary.totalBoughtCents"
                mode="plain"
                class="table-sub-amt"
              />
            </template>
          </el-table-column>

          <el-table-column
            v-for="col in gainColumns"
            :key="col.cents"
            :label="t(col.label)"
            align="right"
            min-width="92"
          >
            <template #default="{ row }">
              <HoldingGain
                :masked="hideAmounts"
                :cents="row.summary[col.cents]"
                :rate="row.summary[col.rate]"
              />
            </template>
          </el-table-column>

          <el-table-column :label="t('holdings.colWeight')" min-width="60" align="center">
            <template #default="{ row }">
              <div v-if="row.summary.status === 'active'" class="pos-cell">
                <el-progress
                  :percentage="holdingPositionRatio(row as EnrichedHolding)"
                  :show-text="false"
                  :stroke-width="6"
                  style="width: 44px"
                />
                <span class="mono pos-pct">{{ holdingPositionPct(row as EnrichedHolding) }}</span>
              </div>
              <el-tag v-else size="small" type="info" effect="plain" round>
                {{ t('positions.redeemed') }}
              </el-tag>
            </template>
          </el-table-column>

          <el-table-column :label="t('holdings.colTermUpdate')" min-width="128">
            <template #default="{ row }">
              <div class="stack-xs">
                <span v-if="row.summary.status === 'settled'" class="mono table-sub">
                  {{ t('holdings.settledOn', { date: row.summary.settledOn ?? '' }) }}
                </span>
                <span v-else-if="row.maturityOn" class="mono table-maturity" :class="{ 'stale-text': row.summary.isMaturingSoonOrOverdue }">
                  {{ t('holdings.dueOn', { date: row.maturityOn }) }}
                </span>
                <span v-else class="table-sub">{{ t('holdings.flexibleTerm') }}</span>
                <span
                  class="mono table-sub"
                  :class="{ 'stale-text': row.summary.isValuationStale }"
                >
                  {{ t('holdings.updatedOn', { date: row.summary.lastValueUpdatedOn }) }}
                </span>
                <MarketLabel
                  v-if="row.market && row.summary.status === 'active'"
                  :market="row.market"
                  :type="row.type"
                  :valuation-date="row.summary.lastValuationOn"
                />
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('common.actions')" align="center" fixed="right" width="128">
            <template #default="{ row }">
              <div class="table-actions">
                <template v-if="!isDemo && row.canEdit && row.summary.status === 'active'">
                  <el-button size="small" link type="primary" class="daily-btn" @click="dailyTarget = row as EnrichedHolding">
                    {{ t('positions.update') }}
                  </el-button>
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
                    {{ t('positions.valuation') }}
                  </el-button>
                  <el-button
                    size="small"
                    link
                    @click="openQuickEvent(row as EnrichedHolding, 'redeem_part')"
                  >
                    {{ t('holdings.actRedeem') }}
                  </el-button>
                </template>
                <RouterLink :to="detailLink(row.id)" class="detail-link">{{ t('holdings.actDetail') }}</RouterLink>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </el-card>
      <div class="stack-md holding-cards portfolio-cards">
        <el-card v-for="item in filteredHoldings" :key="item.id" shadow="never">
          <div class="h5-holding-card">
            <div class="row-between">
              <RouterLink :to="detailLink(item.id)" class="h5-holding-title">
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
                {{ t('positions.redeemed') }}
              </el-tag>
            </div>

            <div v-if="alertsOnly" class="row-wrap">
              <el-tag v-if="item.summary.isMaturingSoonOrOverdue" size="small" type="warning">
                {{ t('holdings.dueOn', { date: item.maturityOn ?? '' }) }}
              </el-tag>
              <el-tag v-if="item.summary.isValuationStale" size="small" type="warning">
                {{ t('holdings.staleDays', { days: item.summary.daysSinceValuationUpdate }) }}
              </el-tag>
            </div>
            <div class="h5-holding-meta">
              <span>
                {{ t('holdingCreate.ownerLabel') }} · {{ owners.get(item.ownerUserId) }}
              </span>
              <span>
                {{ t('holdingCreate.instLabel') }} · {{ institutions.get(item.institutionId) }}
              </span>
              <span v-if="item.symbol" class="mono">{{ item.symbol }}</span>
              <span v-if="item.maturityOn && !alertsOnly" class="mono">
                {{ t('holdings.dueOn', { date: item.maturityOn }) }}
              </span>
            </div>

            <MarketLabel
              v-if="item.market && item.summary.status === 'active'"
              :market="item.market"
              :type="item.type"
              :valuation-date="item.summary.lastValuationOn"
            />

            <div v-if="item.summary.usdMarketCents != null && !hideAmounts" class="field-hint mono">
              {{ formatUsd(item.summary.usdMarketCents) }} × {{ item.summary.lastUsdCnyRate }}
            </div>
            <div class="mobile-amounts h5-metrics-strip">
              <div class="stack-xs">
                <span class="strip-label">{{ t('holdings.colMarket') }}</span>
                <AmountText :masked="hideAmounts"
                  :cents="item.summary.currentMarketCents"
                  mode="plain"
                  class="strip-val"
                />
              </div>
              <div class="stack-xs">
                <span class="strip-label">{{ t('holdings.colBought') }}</span>
                <AmountText :masked="hideAmounts"
                  :cents="item.summary.totalBoughtCents"
                  mode="plain"
                  class="strip-val"
                />
              </div>
              <div v-for="col in gainColumns" :key="col.cents" class="stack-xs">
                <span class="strip-label">{{ t(col.label) }}</span>
                <HoldingGain
                  inline
                  :masked="hideAmounts"
                  :cents="item.summary[col.cents]"
                  :rate="item.summary[col.rate]"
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
              <div class="row-wrap h5-actions">
                <template v-if="!isDemo && item.canEdit && item.summary.status === 'active'">
                  <el-button size="small" plain type="primary" @click="dailyTarget = item">
                    {{ t('positions.update') }}
                  </el-button>
                  <el-button size="small" plain @click="openQuickEvent(item, 'valuation')">
                    {{ t('positions.valuation') }}
                  </el-button>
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
                <RouterLink v-else :to="detailLink(item.id)">
                  <el-button size="small" plain>{{ t('holdings.h5ViewDetail') }}</el-button>
                </RouterLink>
              </div>
            </div>
          </div>
        </el-card>
      </div>
      <p v-if="dailyHint" class="field-hint">{{ dailyHint }}</p>
    </template>
    <DailyGainDialog
      v-if="dailyTarget"
      :holding="dailyTarget"
      @close="dailyTarget = null"
      @saved="loadOverview"
      @value="openValuation"
    />
    <HoldingEventDialog
      v-if="eventTarget && eventModalOpen"
      v-model="eventModalOpen"
      :holding="eventTarget"
      :initial-type="eventType"
      quick
      @saved="loadOverview"
      @refresh="loadOverview"
    />
  </section>
</template>

<style scoped>
.back-link, .detail-link { display: inline-flex; align-items: center; gap: 0.3rem; color: var(--color-accent); font-size: 13px; }
.filters { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) auto; align-items: end; gap: 1rem; }
.filters > label { display: grid; gap: 0.4rem; min-width: 0; font-size: 13px; font-weight: 500; }
.filter-actions { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
.filters .el-button :deep(span) { gap: 0.3rem; }
.positions .page-header { align-items: center; }
.portfolio-table :deep(.el-card__body) { padding: 0.75rem; }
.table-actions { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.1rem; justify-items: center; }
.daily-btn, .detail-link:only-child { grid-column: 1 / -1; font-weight: 600; }
.table-actions .el-button, .h5-actions .el-button { margin: 0; }
.table-name-link, .h5-holding-card { overflow-wrap: anywhere; }
.h5-holding-card .row-between { flex-wrap: wrap; }
@media (min-width: 1024px) {
  .positions .portfolio-cards { display: none; }
}
@media (max-width: 1023px) {
  .portfolio-table { display: none; }
}
@media (max-width: 850px) {
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
  .filter-actions { grid-column: 1 / -1; flex-wrap: wrap; }
}
@media (max-width: 700px) {
  .list-heading { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: 0.45rem; }
  .list-heading .count { grid-row: 1; grid-column: 2; }
  .list-heading .page-title { grid-row: 2; grid-column: 1; }
  .list-heading .el-button { justify-self: end; }
}
.holdings-table :deep(.cell) {
  padding-inline: 5px;
}

@media (max-width: 1359px) {
  .holdings-table :deep(.amount-text) { font-size: 12px; letter-spacing: -0.025em; }
  .holdings-table :deep(th .cell) { font-size: 11px; }
}
.holdings-table :deep(.cell) { overflow-wrap: anywhere; }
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

.h5-actions { margin-left: auto; }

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
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 0.7rem 0.75rem;
  border-radius: var(--radius-md);
  background: var(--color-canvas);
}

@media (max-width: 520px) {
  .h5-metrics-strip {
    grid-template-columns: minmax(0, 1fr);
  }

  .h5-metrics-strip > .stack-xs {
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
