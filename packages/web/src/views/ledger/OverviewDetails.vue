<script setup lang="ts">
import AppDialog from '../../components/common/AppDialog.vue';
import { computed, ref, watch } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import type { WealthPoint } from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { fetchMonthTransactions, type EnrichedTransaction } from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import { useI18n } from '../../i18n';
import { categoryLabel, demoAwareLabel, holdingTypeLabel, institutionLabel } from '../../i18n/domain';
import { useOverviewFormat } from './overviewFormat';
import { gainBasisLabel } from '../holdings/gainBasis';
import type { OverviewSlice } from './OverviewDonut.vue';

export interface OverviewDetail {
  kind: 'assets' | 'worth' | 'holdings' | 'expenses';
  keys?: string[];
}

const props = defineProps<{
  detail: OverviewDetail;
  memberId: string;
  masked: boolean;
  current: WealthPoint;
  assets: OverviewSlice[];
  holdings: EnrichedHolding[];
  expenses: OverviewSlice[];
}>();
const emit = defineEmits<{ close: []; select: [value: OverviewDetail] }>();
const { t } = useI18n();
const { amount } = useOverviewFormat(() => props.masked);

const expenseItems = ref<EnrichedTransaction[]>([]);
const loading = ref(false);
const failed = ref(false);

async function loadExpenses() {
  loading.value = true;
  failed.value = false;
  try {
    const response = await fetchMonthTransactions({
      month: props.current.date.slice(0, 7),
      memberId: props.memberId || undefined,
      includeItems: true,
    });
    expenseItems.value = (response.items ?? []).filter(row => row.type === 'expense');
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

watch(() => props.detail.kind, kind => {
  if (kind === 'expenses') void loadExpenses();
}, { immediate: true });

const title = computed(() => ({
  assets: t('overview.assetsChart'),
  worth: t('overview.netWorth'),
  holdings: t('overview.holdingsChart'),
  expenses: t('overview.expensesChart'),
})[props.detail.kind]);
const visibleHoldings = computed(() =>
  props.holdings.filter(item => !props.detail.keys || props.detail.keys.includes(item.type)),
);
const visibleExpenses = computed(() =>
  expenseItems.value.filter(item => !props.detail.keys || props.detail.keys.includes(item.categoryId)),
);
const total = computed(() => {
  switch (props.detail.kind) {
    case 'assets': return props.current.totalAssetsCents;
    case 'worth': return props.current.netWorthCents;
    case 'holdings': return visibleHoldings.value.reduce((sum, item) => sum + item.summary.currentMarketCents, 0);
    case 'expenses': return props.expenses.reduce((sum, row) =>
      !props.detail.keys || props.detail.keys.includes(row.key) ? sum + row.cents : sum, 0);
  }
});
const memberQuery = computed(() => ({ memberId: props.memberId || undefined }));
</script>

<template>
  <AppDialog
    :model-value="true"
    :title="title"
    width="500px"
    top="8vh"
    class="responsive-dialog"
    append-to-body
    @close="emit('close')"
  >
    <div class="detail-header row-between">
      <span class="field-hint mono">{{ current.date }}</span>
      <AmountText :cents="total" :masked="masked" class="metric-value" />
    </div>

    <template v-if="detail.kind === 'assets' || detail.kind === 'worth'">
      <p class="field-hint">{{ t('overview.definition') }}</p>
      <template v-for="row in assets" :key="row.key">
        <button v-if="row.key === 'holdings'" type="button" class="row" @click="emit('select', { kind: 'holdings' })">
          <span>{{ row.label }}</span><b class="mono">{{ amount(row.cents) }}</b><ChevronRight :size="16" />
        </button>
        <RouterLink v-else class="row" :to="{ path: '/accounts', query: { ...memberQuery, group: row.key } }">
          <span>{{ row.label }}</span><b class="mono">{{ amount(row.cents) }}</b><ChevronRight :size="16" />
        </RouterLink>
      </template>
      <RouterLink
        v-if="detail.kind === 'worth'"
        class="row"
        :to="{ path: '/accounts', query: { ...memberQuery, group: 'debt' } }"
      >
        <span>{{ t('overview.debt') }}</span>
        <b class="mono">{{ amount(-current.liabilitiesCents) }}</b><ChevronRight :size="16" />
      </RouterLink>
    </template>

    <template v-else-if="detail.kind === 'holdings'">
      <p class="field-hint">{{ t('overview.gainHint') }}</p>
      <div class="detail-list">
        <RouterLink v-for="item in visibleHoldings" :key="item.id" class="row" :to="{ path: '/holdings/' + item.id, query: memberQuery }">
          <span>
            {{ demoAwareLabel(item.name) }}
            <small class="field-hint">{{ holdingTypeLabel(item.type) }} · {{ institutionLabel(item.institutionName) }} · {{ demoAwareLabel(item.ownerNickname) }}</small>
          </span>
          <b>
            <AmountText :cents="item.summary.currentMarketCents" :masked="masked" />
            <small class="field-hint">
              {{ t('overview.daily') }}
              <span v-if="!masked && item.summary.dailyGainCents == null">{{ t('returns.pending') }}</span>
              <span v-else class="mono">{{ amount(item.summary.dailyGainCents, { signed: true }) }}</span>
            </small>
            <small v-if="!masked && item.summary.dailyGainCents != null && item.summary.latestGain?.basis" class="field-hint">
              {{ gainBasisLabel(item.summary.latestGain) }}
            </small>
          </b>
          <ChevronRight :size="16" />
        </RouterLink>
        <el-empty v-if="!visibleHoldings.length" :description="t('overview.noActiveHoldings')" :image-size="56" />
      </div>
    </template>

    <template v-else>
      <el-skeleton v-if="loading" :rows="3" animated role="status" :aria-label="t('common.loading')" />
      <el-button v-else-if="failed" @click="loadExpenses">{{ t('common.refreshLatest') }}</el-button>
      <div v-else class="detail-list">
        <RouterLink
          v-for="row in visibleExpenses"
          :key="row.id"
          :to="{ path: '/ledger', query: { ...memberQuery, date: row.occurredOn } }"
          class="row"
        >
          <span>
            {{ categoryLabel(row.categoryName) }}
            <template v-if="row.note && !masked"> · {{ demoAwareLabel(row.note) }}</template>
            <small class="field-hint">
              {{ row.occurredOn }} · {{ demoAwareLabel(row.createdByNickname) }}
              <template v-if="row.accountName"> · {{ demoAwareLabel(row.accountName) }}</template>
            </small>
          </span>
          <b class="mono">{{ amount(row.amountCents) }}</b><ChevronRight :size="16" />
        </RouterLink>
        <el-empty v-if="!visibleExpenses.length" :description="t('overview.noMonthExpense')" :image-size="56" />
      </div>
    </template>

    <template #footer>
      <RouterLink v-if="detail.kind === 'expenses'" class="more" :to="{ path: '/month', query: memberQuery }">{{ t('overview.fullReport') }}</RouterLink>
      <RouterLink v-else-if="detail.kind === 'holdings'" class="more" :to="{ path: '/holdings', query: memberQuery }">{{ t('overview.manageHoldings') }}</RouterLink>
      <RouterLink v-else class="more" :to="{ path: '/accounts', query: memberQuery }">{{ t('accounts.title') }}</RouterLink>
    </template>
  </AppDialog>
</template>

<style scoped>
.detail-header {
  background: var(--color-surface-low);
  padding: 0.9rem 1rem;
  border-radius: var(--radius-md);
  flex-wrap: wrap;
  margin-bottom: 1rem;
}
.detail-header .metric-value { font-size: 22px; }
.detail-list { max-height: 52vh; overflow: auto; margin: 0.65rem 0; }
.row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.7rem 0;
  overflow-wrap: anywhere;
  background: none;
  border: 0;
  border-bottom: 1px solid var(--color-divider);
  color: var(--color-ink);
  font-weight: 600;
  text-align: left;
}
.row:last-child { border-bottom: 0; }
.row > span { flex: 1; }
.row b { max-width: 48%; text-align: right; }
.row svg { flex-shrink: 0; color: var(--color-placeholder); }
.row:hover, .more { color: var(--color-accent); }
small { display: block; margin-top: 0.3rem; font-weight: 400; }
.more { font-size: 13px; font-weight: 600; }
</style>
