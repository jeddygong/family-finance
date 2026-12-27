<script setup lang="ts">
import { isDemo } from '../../demo-mode';
import { computed, onMounted, ref, watch } from 'vue';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Clock,
  Download,
  Eye,
  EyeOff,
  Plus,
  ReceiptText,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next';
import {
  formatMoney,
  formatSignedProfit,
  type ExpenseBreakdown,
  type HoldingType,
  type TotalsSummary,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { CSV_EXPORT_URL } from '../../api/csv';
import {
  fetchHoldingsOverview,
  type EnrichedHolding,
  type HoldingInstitutionGroup,
} from '../../api/holdings';
import {
  fetchDayTransactions,
  fetchMonthTransactions,
  type EnrichedTransaction,
} from '../../api/transactions';
import AmountText from '../../components/common/AmountText.vue';
import DonutChart, { type DonutSegment } from '../../components/common/DonutChart.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();

const loading = ref(true);
const loadError = ref('');
const hideAmounts = ref(false);

const monthTotals = ref<TotalsSummary>({ income: 0, expense: 0, balance: 0 });
const monthBreakdown = ref<ExpenseBreakdown>({ total: 0, rows: [] });
const todayItems = ref<EnrichedTransaction[]>([]);
const holdingsTotals = ref({ totalMarketCents: 0, totalGainCents: 0 });
const holdingsGroups = ref<HoldingInstitutionGroup[]>([]);
const maturingAlerts = ref<EnrichedHolding[]>([]);
const staleAlerts = ref<EnrichedHolding[]>([]);

const activeHoldings = computed(() => holdingsGroups.value.flatMap((g) => g.items));

const savingsRatePct = computed(() => {
  if (monthTotals.value.income <= 0) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round((monthTotals.value.balance * 100) / monthTotals.value.income)),
  );
});

const holdingDonutSegments = computed<DonutSegment[]>(() => {
  const total = holdingsTotals.value.totalMarketCents;
  const buckets: Array<{ key: HoldingType; label: string; color: string }> = [
    { key: 'demand', label: '活期类', color: '#0051d5' },
    { key: 'fixed', label: '定期类', color: '#069669' },
    { key: 'fund', label: '基金', color: '#0b1c30' },
  ];
  return buckets.map((bucket) => {
    const cents = activeHoldings.value
      .filter((item) => item.type === bucket.key)
      .reduce((sum, item) => sum + item.summary.currentMarketCents, 0);
    return {
      key: bucket.key,
      label: bucket.label,
      cents,
      percent: total > 0 ? Math.round((cents * 100) / total) : 0,
      color: bucket.color,
    };
  });
});

function maskOrFormat(cents: number, signed = false): string {
  if (hideAmounts.value) return '¥ ••••••';
  return signed ? formatSignedProfit(cents) : formatMoney(cents);
}

function maturityText(item: EnrichedHolding): string {
  const days = item.summary.daysUntilMaturity;
  if (days === null) return '';
  if (days < 0) return `逾期 ${Math.abs(days)} 天`;
  if (days === 0) return '今日到期';
  return `剩余 ${days} 天`;
}

async function loadDashboard() {
  loading.value = true;
  loadError.value = '';
  try {
    const [dayRes, monthRes, holdingsRes] = await Promise.all([
      fetchDayTransactions(),
      fetchMonthTransactions(),
      fetchHoldingsOverview(),
      dict.loadMembers(),
    ]);
    auth.setToday(dayRes.today);
    todayItems.value = dayRes.items;
    monthTotals.value = monthRes.totals;
    monthBreakdown.value = monthRes.expenseBreakdown;
    holdingsTotals.value = holdingsRes.totals;
    holdingsGroups.value = holdingsRes.groups;
    maturingAlerts.value = holdingsRes.attention.maturingOrOverdue;
    staleAlerts.value = holdingsRes.attention.staleValuation;
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : '加载财务总览失败';
  } finally {
    loading.value = false;
  }
}

function exportCsv() {
  window.location.href = CSV_EXPORT_URL;
}

watch([() => modals.ledgerVersion, () => modals.holdingsVersion], () => {
  void loadDashboard();
});

onMounted(() => {
  void loadDashboard();
});
</script>

<template>
  <section class="stack-lg">
    <!-- ==================== MOBILE H5 HERO ==================== -->
    <div class="mobile-only stack-md">
      <div class="row-between">
        <div class="row-wrap">
          <el-avatar :size="36" class="h5-greeting-avatar">
            {{ auth.user?.nickname?.[0] ?? '家' }}
          </el-avatar>
          <div>
            <strong class="h5-greeting-name">{{ auth.user?.nickname }}</strong>
            <span class="h5-greeting-sub">{{ auth.family?.name }}</span>
          </div>
        </div>
        <el-button
          circle
          plain
          type="primary"
          size="small"
          aria-label="隐藏或显示金额"
          @click="hideAmounts = !hideAmounts"
        >
          <EyeOff v-if="hideAmounts" :size="15" :stroke-width="1.75" />
          <Eye v-else :size="15" :stroke-width="1.75" />
        </el-button>
      </div>

      <div class="hero-dark-card">
        <div class="row-between">
          <span class="hero-kicker">本月家庭净结余（CNY）</span>
          <span class="hero-pill">储蓄率 {{ savingsRatePct }}%</span>
        </div>

        <div class="hero-balance mono">{{ maskOrFormat(monthTotals.balance) }}</div>

        <div class="hero-three-cols hero-dark-subpanel">
          <div>
            <span class="hero-col-label">本月入账</span>
            <strong class="hero-col-val mono">{{ maskOrFormat(monthTotals.income) }}</strong>
          </div>
          <div>
            <span class="hero-col-label">本月支出</span>
            <strong class="hero-col-val hero-expense mono">
              {{ maskOrFormat(monthTotals.expense) }}
            </strong>
          </div>
          <div>
            <span class="hero-col-label">理财市值</span>
            <strong class="hero-col-val hero-emerald mono">
              {{ maskOrFormat(holdingsTotals.totalMarketCents) }}
            </strong>
          </div>
        </div>
      </div>

      <div class="h5-quick-strip">
        <el-button type="primary" round size="small" @click="modals.openTransactionCreate()">
          <Plus :size="14" :stroke-width="2.2" class="btn-ico" />
          <span>记一笔</span>
        </el-button>
        <RouterLink to="/ledger">
          <el-button plain round size="small">
            <ReceiptText :size="14" :stroke-width="1.75" class="btn-ico" />
            日常流水
          </el-button>
        </RouterLink>
        <RouterLink to="/holdings">
          <el-button plain round size="small">
            <TrendingUp :size="14" :stroke-width="1.75" class="btn-ico" />
            理财持仓
          </el-button>
        </RouterLink>
        <RouterLink to="/month">
          <el-button plain round size="small">
            <BarChart3 :size="14" :stroke-width="1.75" class="btn-ico" />
            报表分析
          </el-button>
        </RouterLink>
      </div>
    </div>

    <!-- ==================== DESKTOP PC BANNER & 4 KPI CARDS ==================== -->
    <div class="desktop-only stack-lg">
      <div class="welcome-banner row-between">
        <div class="row-wrap">
          <span class="banner-icon">
            <Sparkles :size="16" :stroke-width="1.75" />
          </span>
          <span class="banner-text">
            <strong>家庭财务工作台</strong> / {{ auth.family?.name }} ·
            {{ dict.activeMembers.length }} 位家庭成员共同管理
          </span>
        </div>
        <div class="row-wrap">
          <span class="field-hint mono">家庭基准日：{{ auth.today }}</span>
          <el-button v-if="!isDemo" link type="primary" @click="exportCsv">
            <span>导出收支对账单</span>
            <Download :size="14" :stroke-width="1.75" class="btn-ico-right" />
          </el-button>
        </div>
      </div>

      <div class="metrics-grid-4">
        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">本月累计收入 (INFLOW)</span>
            <span class="metric-icon metric-icon-emerald">
              <ArrowDownLeft :size="16" :stroke-width="2" />
            </span>
          </div>
          <AmountText :cents="monthTotals.income" mode="income" class="metric-value" />
          <div class="metric-foot">
            <el-tag size="small" type="success" effect="light" round>家庭当月入账</el-tag>
            <RouterLink to="/ledger" class="mini-link">记账明细</RouterLink>
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">本月累计支出 (OUTFLOW)</span>
            <span class="metric-icon metric-icon-rose">
              <ArrowUpRight :size="16" :stroke-width="2" />
            </span>
          </div>
          <AmountText :cents="monthTotals.expense" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <span>覆盖 {{ monthBreakdown.rows.length }} 个支出分类</span>
            <RouterLink to="/month" class="mini-link">支出构成</RouterLink>
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">本月净结余 (BALANCE)</span>
            <span class="metric-icon metric-icon-blue">
              <Wallet :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :cents="monthTotals.balance" mode="balance" class="metric-value" />
          <div class="stack-xs">
            <div class="metric-foot">
              <span>月度储蓄率</span>
              <span class="mono">{{ savingsRatePct }}%</span>
            </div>
            <el-progress :percentage="savingsRatePct" :show-text="false" :stroke-width="5" />
          </div>
        </div>

        <div class="metric-card">
          <div class="metric-top">
            <span class="metric-label">持有中理财市值 (HOLDINGS)</span>
            <span class="metric-icon">
              <TrendingUp :size="16" :stroke-width="1.75" />
            </span>
          </div>
          <AmountText :cents="holdingsTotals.totalMarketCents" mode="plain" class="metric-value" />
          <div class="metric-foot">
            <AmountText
              :cents="holdingsTotals.totalGainCents"
              mode="holding-gain"
              class="gain-inline"
            />
            <el-tag size="small" type="info" effect="plain" round>独立于收支账本</el-tag>
          </div>
        </div>
      </div>
    </div>

    <el-alert v-if="loadError" type="error" :title="loadError" show-icon :closable="false" />

    <!-- ==================== MIDDLE ANALYTICS GRID ==================== -->
    <div class="overview-mid-grid">
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <div>
              <h2 class="section-title">本月支出分类占比</h2>
              <p class="field-hint">基于本月未删除支出实时聚合，按金额从高到低排列</p>
            </div>
            <RouterLink to="/month" class="mini-link row-wrap">
              <span>完整月报</span>
              <ArrowRight :size="14" :stroke-width="1.75" />
            </RouterLink>
          </div>

          <el-skeleton v-if="loading && monthBreakdown.rows.length === 0" :rows="4" animated />
          <el-empty v-else-if="monthBreakdown.rows.length === 0" description="本月还没有支出记录" :image-size="64">
            <el-button type="primary" size="small" @click="modals.openTransactionCreate()">
              记一笔
            </el-button>
          </el-empty>
          <div v-else class="stack-sm">
            <div v-for="row in monthBreakdown.rows.slice(0, 6)" :key="row.id" class="cat-bar-item">
              <div class="row-between">
                <span class="cat-bar-name">{{ row.name }}</span>
                <div class="row-wrap">
                  <AmountText :cents="row.cents" mode="plain" class="cat-bar-amt" />
                  <span class="mono cat-bar-pct">{{ row.percent }}%</span>
                </div>
              </div>
              <el-progress
                :percentage="Math.min(100, Math.max(2, row.percent))"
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
            <div>
              <h2 class="section-title">理财配置分布</h2>
              <p class="field-hint">持有中产品按类型占比</p>
            </div>
            <RouterLink to="/holdings" class="mini-link">持仓明细</RouterLink>
          </div>

          <el-empty v-if="activeHoldings.length === 0" description="还没有持有中的理财产品" :image-size="64">
            <el-button v-if="!isDemo" type="primary" plain size="small" @click="modals.openHoldingCreate()">
              新增理财
            </el-button>
          </el-empty>
          <DonutChart
            v-else
            :segments="holdingDonutSegments"
            center-label="持有中"
            :center-value="`${activeHoldings.length}只`"
          />
        </div>
      </el-card>
    </div>

    <!-- ==================== BOTTOM LIVE FEEDS ==================== -->
    <div class="overview-bottom-grid">
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <div class="row-wrap">
              <h2 class="section-title">今日收支动态</h2>
              <el-tag size="small" effect="light" round>实时流水</el-tag>
            </div>
            <RouterLink to="/ledger" class="mini-link row-wrap">
              <span>查看全部</span>
              <ArrowRight :size="14" :stroke-width="1.75" />
            </RouterLink>
          </div>

          <el-empty v-if="todayItems.length === 0" description="今天还没有记账记录" :image-size="60">
            <el-button type="primary" size="small" @click="modals.openTransactionCreate()">
              <Plus :size="14" :stroke-width="2" class="btn-ico" />
              记一笔
            </el-button>
          </el-empty>

          <div v-else class="feed-list">
            <RouterLink
              v-for="item in todayItems.slice(0, 6)"
              :key="item.id"
              to="/ledger"
              class="feed-row"
            >
              <div class="feed-left">
                <span
                  class="feed-icon"
                  :class="item.type === 'income' ? 'metric-icon-emerald' : 'metric-icon-blue'"
                >
                  <ArrowDownLeft v-if="item.type === 'income'" :size="16" :stroke-width="2" />
                  <ArrowUpRight v-else :size="16" :stroke-width="2" />
                </span>
                <div class="stack-xs">
                  <strong class="feed-title">{{ item.categoryName }}</strong>
                  <span class="field-hint">
                    {{ item.createdByNickname }}
                    <template v-if="item.note"> · {{ item.note }}</template>
                  </span>
                </div>
              </div>

              <div class="feed-right">
                <AmountText
                  :cents="item.amountCents"
                  :mode="item.type === 'income' ? 'income' : 'expense'"
                  class="feed-amt"
                />
                <span class="field-hint mono">今日 {{ item.occurredAt.slice(11, 16) }}</span>
              </div>
            </RouterLink>
          </div>
        </div>
      </el-card>

      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <h2 class="section-title">理财前瞻与到期提醒</h2>
            <RouterLink to="/holdings" class="mini-link">管理持仓</RouterLink>
          </div>

          <div class="holdings-summary-banner">
            <div class="row-between">
              <span class="field-hint">持有中累计收益</span>
              <el-tag size="small" type="info" effect="plain" round>独立核算</el-tag>
            </div>
            <AmountText
              :cents="holdingsTotals.totalGainCents"
              mode="holding-gain"
              class="summary-banner-val"
            />
            <span class="field-hint">买入和赎回不计入日常收支合计</span>
          </div>

          <el-empty
            v-if="maturingAlerts.length === 0 && staleAlerts.length === 0"
            description="近 30 天内无到期产品，所有市值均已及时更新"
            :image-size="56"
          />

          <div v-else class="stack-sm">
            <RouterLink
              v-for="item in maturingAlerts.slice(0, 4)"
              :key="`m-${item.id}`"
              :to="`/holdings/${item.id}`"
              class="reminder-row"
            >
              <div class="stack-xs">
                <div class="row-wrap">
                  <strong>{{ item.name }}</strong>
                  <el-tag size="small" type="warning" effect="light" round>
                    <AlertTriangle :size="11" :stroke-width="1.75" class="tag-ico" />
                    {{ maturityText(item) }}
                  </el-tag>
                </div>
                <span class="field-hint mono">
                  {{ item.institutionName }} · 到期 {{ item.maturityOn }}
                </span>
              </div>
              <AmountText :cents="item.summary.currentMarketCents" mode="plain" class="feed-amt" />
            </RouterLink>

            <RouterLink
              v-for="item in staleAlerts.slice(0, 4)"
              :key="`s-${item.id}`"
              :to="`/holdings/${item.id}`"
              class="reminder-row"
            >
              <div class="stack-xs">
                <div class="row-wrap">
                  <strong>{{ item.name }}</strong>
                  <el-tag size="small" type="info" effect="light" round>
                    <Clock :size="11" :stroke-width="1.75" class="tag-ico" />
                    超30天未更新
                  </el-tag>
                </div>
                <span class="field-hint mono">
                  {{ item.institutionName }} · 上次更新 {{ item.summary.lastValueUpdatedOn }}
                </span>
              </div>
              <AmountText :cents="item.summary.currentMarketCents" mode="plain" class="feed-amt" />
            </RouterLink>
          </div>
        </div>
      </el-card>
    </div>
  </section>
</template>

<style scoped>
.h5-greeting-avatar {
  background: var(--color-ink);
  color: #ffffff;
  font-weight: 700;
}

.h5-greeting-name {
  display: block;
  font-size: 15px;
  color: var(--color-ink);
}

.h5-greeting-sub {
  font-size: 12px;
  color: var(--color-muted);
}

.hero-kicker {
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}

.hero-pill {
  padding: 0.18rem 0.6rem;
  border-radius: 9999px;
  background: rgba(16, 185, 129, 0.22);
  color: #6ee7b7;
  font-size: 11px;
  font-weight: 600;
}

.hero-balance {
  font-size: 30px;
  line-height: 36px;
  font-weight: 700;
  letter-spacing: -0.025em;
}

.hero-three-cols {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.5rem;
}

.hero-col-label {
  display: block;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.64);
  margin-bottom: 0.2rem;
}

.hero-col-val {
  font-size: 13px;
  font-weight: 600;
  color: #ffffff;
}

.hero-expense {
  color: #fda4af;
}

.hero-emerald {
  color: #6ee7b7;
}

.h5-quick-strip {
  display: flex;
  gap: 0.45rem;
  overflow-x: auto;
  padding-bottom: 0.15rem;
}

.btn-ico {
  margin-right: 4px;
}

.btn-ico-right {
  margin-left: 4px;
}

.tag-ico {
  margin-right: 3px;
  vertical-align: -1px;
}

.welcome-banner {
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

.banner-text {
  font-size: 13px;
  color: var(--color-ink-variant);
}

.banner-text strong {
  color: var(--color-ink);
}

.mini-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent);
}

.gain-inline {
  font-size: 12px;
  font-weight: 700;
}

.overview-mid-grid,
.overview-bottom-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 1.1rem;
}

@media (min-width: 1024px) {
  .overview-mid-grid {
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
    gap: 1.25rem;
  }

  .overview-bottom-grid {
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    gap: 1.25rem;
  }
}

.cat-bar-item {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.cat-bar-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-ink);
}

.cat-bar-amt {
  font-size: 13px;
  font-weight: 600;
}

.cat-bar-pct {
  font-size: 12px;
  color: var(--color-muted);
  min-width: 34px;
  text-align: right;
}

.feed-list {
  display: flex;
  flex-direction: column;
}

.feed-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.7rem 0;
  border-bottom: 1px solid var(--color-divider);
}

.feed-row:last-child {
  border-bottom: none;
}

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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.feed-title {
  font-size: 14px;
  color: var(--color-ink);
}

.feed-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.1rem;
  flex-shrink: 0;
}

.feed-amt {
  font-size: 14px;
  font-weight: 700;
}

.holdings-summary-banner {
  padding: 0.9rem 1rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-low);
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.summary-banner-val {
  font-size: 22px;
  font-weight: 700;
}

.reminder-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 0.9rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.reminder-row:hover {
  border-color: var(--color-accent-bright);
}
</style>
