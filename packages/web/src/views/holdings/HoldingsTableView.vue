<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Eye, EyeOff, RotateCcw, Search } from 'lucide-vue-next';
import { sumActiveHoldingsOverview, type HoldingEventType, type HoldingType } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { isDemo } from '../../demo-mode';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import { demoAwareLabel, holdingTypeLabel, institutionLabel, localizeMessage, unitLabel } from '../../i18n/domain';
import AmountText from '../../components/common/AmountText.vue';
import HoldingEventDialog from '../../components/business/HoldingEventDialog.vue';
import HoldingGain from './HoldingGain.vue';
import HoldingDailyGain from './HoldingDailyGain.vue';
import HoldingProductCodes from './HoldingProductCodes.vue';
import DailyGainDialog from './DailyGainDialog.vue';
import MarketLabel from './MarketLabel.vue';
import MarketAction from './MarketAction.vue';
import { marketPresentation } from './marketDisplay';
import { useMarketSync } from './useMarketSync';
import { useHoldingsOverview } from './useHoldingsOverview';
import { filterPositions, productTypes } from './holdingFilters';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const { t, isZh } = useI18n();
const { currencyCode, formatCurrency } = useMoney();
const dailyTarget = ref<EnrichedHolding | null>(null);
const { allHoldings, activeItems, loading, loadError, hideAmounts, loadOverview } =
  useHoldingsOverview(() => eventModalOpen.value || !!dailyTarget.value || !!syncing.value);
const { syncing, refreshPrice } = useMarketSync(loadOverview);
function offerManual(item: EnrichedHolding) {
  return item.market && marketPresentation(item.market, item.type, auth.today, auth.isAdmin).action !== 'manual';
}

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
// Keep names and reference codes out of URLs and browser history.
const search = ref('');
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
const ascending = computed(() => route.query.order === 'asc');
function toggleSort(sort: string) {
  const order = route.query.sort === sort && !ascending.value ? 'asc' : undefined;
  void router.replace({ query: { ...route.query, sort, order } });
}
const filteredHoldings = computed(() => filterPositions(allHoldings.value, {
  status: status.value, alertsOnly: alertsOnly.value, owner: owner.value, type: type.value, institution: institution.value,
  sort: String(route.query.sort ?? 'market'), ascending: ascending.value,
  search: search.value,
}, demoAwareLabel));
function detailLink(id: string) {
  return { name: 'holding-detail', params: { id }, query: { ...route.query, from: 'list' } };
}
function resetFilters() {
  search.value = '';
  void router.replace({ name: 'holdings-list', query: { sort: route.query.sort, order: route.query.order } });
}
function openValuation() {
  if (dailyTarget.value) openQuickEvent(dailyTarget.value, 'valuation');
  dailyTarget.value = null;
}

type QuickEvent = Exclude<HoldingEventType, 'buy_initial'>;
const eventModalOpen = ref(false);
const initialUnits = ref(false);
const eventTarget = ref<EnrichedHolding | null>(null);
const eventType = ref<QuickEvent>('valuation');

function openQuickEvent(item: EnrichedHolding, type: QuickEvent, addUnits = false) {
  initialUnits.value = addUnits;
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

function formatHoldingQuantity(item: EnrichedHolding): string {
  if (item.summary.quantity == null) return '—';
  if (hideAmounts.value) return '••••';
  return item.type === 'gold'
    ? t('gold.batchQuantity', { units: item.summary.quantity })
    : item.summary.quantity;
}

const gainColumns = computed(() => ([
  { sort: 'daily', label: 'performance.daily', cents: 'dailyGainCents', rate: 'dailyReturnPct' },
  { sort: 'gain', label: 'holdings.colGain', cents: 'cumulativeGainCents', rate: 'cumulativeReturnPct' },
] as const).map(col => {
  const active = route.query.sort === col.sort;
  return {
    ...col, active,
    icon: !active ? ArrowUpDown : ascending.value ? ArrowUp : ArrowDown,
    action: t(active && !ascending.value ? 'positions.sortAsc' : 'positions.sortDesc', { label: t(col.label) }),
  };
}));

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
      <el-input
        v-model="search" class="position-search" clearable :prefix-icon="Search"
        :placeholder="t('bankSales.search')" :aria-label="t('bankSales.search')"
      />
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
      <div class="mobile-sort">
        <button
          v-for="col in gainColumns" :key="col.sort" type="button" class="gain-sort"
          :class="{ active: col.active }" :aria-label="col.action" @click="toggleSort(col.sort)"
        >
          {{ t(col.label) }} <component :is="col.icon" :size="15" aria-hidden="true" />
        </button>
      </div>
      <el-card shadow="never" class="portfolio-table">
        <el-table :data="filteredHoldings" row-key="id" class="holdings-table">
          <el-table-column :label="t('holdingCreate.nameLabel')" min-width="116">
            <template #default="{ row }">
              <RouterLink :to="detailLink(row.id)" class="table-name-link">
                <span class="row-wrap">
                  <strong>{{ demoAwareLabel(row.name) }}</strong>
                  <el-tag size="small" effect="light" round>
                    {{ holdingTypeLabel(row.type as HoldingType) }}
                  </el-tag>
                  <el-tag
                    v-if="row.currency !== currencyCode"
                    size="small"
                    type="success"
                    effect="plain"
                    round
                    class="mono"
                  >
                    {{ row.currency }}
                  </el-tag>
                </span>
                <span v-if="row.summary.usdMarketCents != null && !hideAmounts" class="table-sub mono">
                  {{ formatCurrency(row.summary.usdMarketCents, row.currency) }} × {{ row.summary.lastUsdCnyRate }}
                </span>
              </RouterLink>
            </template>
          </el-table-column>

          <el-table-column :label="t('bankSales.product')" min-width="116">
            <template #default="{ row }">
              <HoldingProductCodes :holding="row as EnrichedHolding" />
            </template>
          </el-table-column>

          <el-table-column :label="t('holdingCreate.ownerLabel')" :min-width="isZh ? 50 : 56">
            <template #default="{ row }">{{ owners.get(row.ownerUserId) }}</template>
          </el-table-column>
          <el-table-column :label="t('holdingCreate.instLabel')" :min-width="isZh ? 60 : 86">
            <template #default="{ row }">{{ institutions.get(row.institutionId) }}</template>
          </el-table-column>
          <el-table-column :label="t('positions.boughtOn')" min-width="86">
            <template #default="{ row }"><time class="mono table-sub">{{ row.firstBoughtOn }}</time></template>
          </el-table-column>
          <el-table-column :label="t('position.quantity')" align="right" :min-width="isZh ? 82 : 86">
            <template #default="{ row }">
              <span class="mono" :class="row.summary.quantity != null ? 'table-sub-amt' : 'table-sub'">
                {{ formatHoldingQuantity(row as EnrichedHolding) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column :label="t('holdings.colMarket')" align="right" :min-width="isZh ? 94 : 102">
            <template #default="{ row }">
              <AmountText :masked="hideAmounts" :cents="row.summary.currentMarketCents" mode="plain" class="table-amt" />
            </template>
          </el-table-column>

          <el-table-column :label="t('holdings.colBought')" align="right" :min-width="isZh ? 98 : 102">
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
            :min-width="isZh ? 94 : 98"
          >
            <template #header>
              <button
                type="button" class="gain-sort" :class="{ active: col.active }"
                :aria-label="col.action" :title="col.action" @click="toggleSort(col.sort)"
              >
                {{ t(col.label) }} <component :is="col.icon" :size="14" aria-hidden="true" />
              </button>
            </template>
            <template #default="{ row }">
              <HoldingDailyGain
                v-if="col.sort === 'daily'"
                :summary="row.summary" :today="auth.today" :masked="hideAmounts"
              />
              <HoldingGain
                v-else :masked="hideAmounts"
                :cents="row.summary[col.cents]" :rate="row.summary[col.rate]"
              />
            </template>
          </el-table-column>

          <el-table-column :label="t('holdings.colWeight')" min-width="56" align="center">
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

          <el-table-column :label="t('holdings.colTermUpdate')" min-width="116">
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

          <el-table-column :label="t('common.actions')" align="center" fixed="right" :width="isDemo ? 64 : isZh ? 116 : 136">
            <template #default="{ row }">
              <div class="table-actions">
                <template v-if="!isDemo && row.canEdit && row.summary.status === 'active'">
                  <MarketAction
                    compact :holding="row as EnrichedHolding" :busy="syncing" :disabled="loading"
                    @sync="refreshPrice" @manual="dailyTarget = row as EnrichedHolding" @units="openQuickEvent(row as EnrichedHolding, 'valuation', true)"
                  />
                  <el-button v-if="offerManual(row as EnrichedHolding)" size="small" link class="daily-btn" @click="dailyTarget = row as EnrichedHolding">
                    {{ t('quotes.manualUpdate') }}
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
              <span>{{ t('positions.boughtOn') }} · <time class="mono">{{ item.firstBoughtOn }}</time></span>
              <span v-if="item.summary.quantity != null">
                {{ unitLabel(item.type, 'quantity') }} · <span class="mono">{{ hideAmounts ? '••••' : item.summary.quantity }}</span>
              </span>
              <span v-if="item.maturityOn && !alertsOnly" class="mono">
                {{ t('holdings.dueOn', { date: item.maturityOn }) }}
              </span>
            </div>

            <HoldingProductCodes :holding="item" />
            <MarketLabel
              v-if="item.market && item.summary.status === 'active'"
              :market="item.market"
              :type="item.type"
              :valuation-date="item.summary.lastValuationOn"
            />

            <div v-if="item.summary.usdMarketCents != null && !hideAmounts" class="field-hint mono">
              {{ formatCurrency(item.summary.usdMarketCents, item.currency) }} × {{ item.summary.lastUsdCnyRate }}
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
                <HoldingDailyGain
                  v-if="col.sort === 'daily'" inline
                  :summary="item.summary" :today="auth.today" :masked="hideAmounts"
                />
                <HoldingGain
                  v-else inline :masked="hideAmounts"
                  :cents="item.summary[col.cents]" :rate="item.summary[col.rate]"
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
                  <MarketAction
                    :holding="item" :busy="syncing" :disabled="loading"
                    @sync="refreshPrice" @manual="dailyTarget = item" @units="openQuickEvent(item, 'valuation', true)"
                  />
                  <el-button v-if="offerManual(item)" size="small" plain @click="dailyTarget = item">
                    {{ t('quotes.manualUpdate') }}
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
      :initial-units="initialUnits"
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
.position-search { width: min(100%, 19rem); }
.portfolio-table :deep(.el-card__body) { padding: 0.5rem; }
.table-actions { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.1rem; justify-items: center; }
.table-actions :deep(.market-action), .daily-btn, .detail-link:only-child { grid-column: 1 / -1; font-weight: 600; }
.table-actions .el-button, .h5-actions .el-button { margin: 0; }
.table-name-link, .h5-holding-card { overflow-wrap: anywhere; }
.h5-holding-card .row-between { flex-wrap: wrap; }
.gain-sort {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  cursor: pointer;
}
.gain-sort svg { flex: none; }
.gain-sort.active, .gain-sort:hover { color: var(--color-accent); }
.mobile-sort { display: flex; gap: 0.5rem; font-size: 13px; color: var(--color-muted); }
.mobile-sort .gain-sort {
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
}
.mobile-sort .active { border-color: currentColor; }
@media (min-width: 1024px) {
  .positions .portfolio-cards, .mobile-sort { display: none; }
}
@media (max-width: 1023px) {
  .portfolio-table { display: none; }
}
@media (max-width: 850px) {
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
  .filter-actions { grid-column: 1 / -1; flex-wrap: wrap; }
}
@media (max-width: 700px) {
  .position-search { width: 100%; }
  .list-heading { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: 0.45rem; }
  .list-heading .count { grid-row: 1; grid-column: 2; }
  .list-heading .page-title { grid-row: 2; grid-column: 1; }
  .list-heading .el-button { justify-self: end; }
}
.holdings-table :deep(.cell) {
  padding-inline: 5px;
}
.holdings-table :deep(th .cell) { white-space: normal; }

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
