<script setup lang="ts">
import AppDialog from '../../components/common/AppDialog.vue';
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-vue-next';
import {
  MAX_HOLDING_NAME_LENGTH,
  MESSAGES,
  computeHoldingReturns,
  investmentCashDelta,
  validInstrumentField,
  type HoldingComputedSummary,
  type HoldingEventType,
  type HoldingType,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { syncMarket } from '../../api/market';
import { isDemo } from '../../demo-mode';
import DailyGainDialog from './DailyGainDialog.vue';
import HoldingTrend from './HoldingTrend.vue';
import MarketSummary from './MarketSummary.vue';
import { syncFeedback } from './marketDisplay';
import { useHoldingRefresh } from './useHoldingRefresh';
import { accountReversals } from './investmentForm';
import {
  deleteHolding,
  deleteHoldingEvent,
  fetchHoldingDetail,
  restoreHolding,
  restoreHoldingEvent,
  updateHolding,
  type EnrichedHolding,
  type EnrichedHoldingEvent,
} from '../../api/holdings';
import HoldingEventDialog from '../../components/business/HoldingEventDialog.vue';
import HoldingInstrumentFields from '../../components/business/HoldingInstrumentFields.vue';
import HoldingTypeSelect from '../../components/business/HoldingTypeSelect.vue';
import InvestmentAccountField from '../../components/business/InvestmentAccountField.vue';
import AmountText from '../../components/common/AmountText.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import {
  demoAwareLabel,
  holdingEventLabel,
  holdingTypeLabel,
  institutionLabel,
  localizeMessage,
  unitLabel,
} from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';
import { useUndoStore } from '../../stores/undo';

const route = useRoute();
const router = useRouter();
const holdingsRoute = computed(() => ({ path: '/holdings', query: { memberId: route.query.memberId } }));
const backToList = computed(() => {
  const { from, ...query } = route.query;
  return from === 'list' ? { name: 'holdings-list', query } : null;
});
const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();
const undo = useUndoStore();
const { t } = useI18n();
const { currencyCode, formatMoney, formatUsd, formatSignedProfit, formatRate } = useMoney();

const holdingId = String(route.params.id ?? '');
const loading = ref(true);
const loadError = ref('');
const holding = ref<EnrichedHolding | null>(null);
const summary = ref<HoldingComputedSummary | null>(null);
const events = ref<EnrichedHoldingEvent[]>([]);
const hasLinkedAccounts = computed(() => events.value.some(event => event.accountId));
const ownerLocked = computed(() => hasLinkedAccounts.value || (
  !!holding.value?.defaultAccountId && !auth.isAdmin && auth.user?.id !== holding.value.ownerUserId
));

const blockedCashEntry = computed(() => events.value.some(event => event.accountId && !event.canEdit));
const eventModalOpen = ref(false);
const dailyOpen = ref(false);
const syncing = ref(false);
const linked = computed(() => holding.value?.market?.mode === 'ready');
const editingEvent = ref<EnrichedHoldingEvent | null>(null);
const eventType = ref<Exclude<HoldingEventType, 'buy_initial'>>('buy_more');
const points = computed(() => computeHoldingReturns(
  events.value.map((event) => ({ ...event, deletedAt: null })),
  currencyCode.value,
));
const pointsByDay = computed(() => new Map(points.value.map((point) => [point.date, point])));
const todayPoint = computed(() => pointsByDay.value.get(auth.today));
const gainPoint = computed(() => {
  if (todayPoint.value?.gainCents != null) return todayPoint.value;
  const date = holding.value?.market?.quoteDate;
  if (date && date === summary.value?.lastValuationOn && summary.value.status === 'active') {
    return pointsByDay.value.get(date);
  }
  return undefined;
});
const interval = computed(() => gainPoint.value?.kind === 'interval');
const gainLabel = computed(() => {
  if (interval.value) return t('performance.interval');
  const point = gainPoint.value;
  return point?.kind === 'daily' && point.date < auth.today
    ? t('quotes.recent', { date: point.date })
    : t('performance.today');
});

// The API returns newest first. Show the day's gain once alongside its final event.
const history = computed(() => events.value.map((event, index, all) => ({
  event,
  point: all[index - 1]?.occurredOn === event.occurredOn
    ? undefined
    : pointsByDay.value.get(event.occurredOn),
})));

const infoModalOpen = ref(false);
const infoSubmitting = ref(false);
const infoError = ref('');
const infoConflict = ref(false);
const infoForm = reactive({
  name: '',
  symbol: '',
  exchange: '',
  institutionId: '',
  type: 'demand' as HoldingType,
  ownerUserId: '',
  defaultAccountId: null as string | null,
  maturityOn: '',
  note: '',
});

function resetDefaultForOwner(ownerId: string) {
  infoForm.defaultAccountId = ownerId === holding.value?.ownerUserId
    ? holding.value.defaultAccountId ?? null : null;
}

let request = 0;
const refresh = useHoldingRefresh(
  () => loading.value || syncing.value || dailyOpen.value || infoModalOpen.value || eventModalOpen.value,
  () => holding.value?.market?.autoSync,
  () => loadDetail(true),
);

async function loadDetail(background = false) {
  const token = ++request;
  if (!background) {
    loading.value = true;
    loadError.value = '';
  }
  try {
    const res = await fetchHoldingDetail(holdingId);
    if (token !== request || (background && !refresh.available())) return;
    refresh.markLoaded();
    loadError.value = '';
    auth.setToday(res.today);
    holding.value = res.holding;
    summary.value = res.summary;
    events.value = res.events;
  } catch (error) {
    if (token !== request || background) return;
    loadError.value = error instanceof ApiError ? error.message : t('holdingDetail.loadError');
  } finally {
    if (token === request) loading.value = false;
  }
}

async function updateGain() {
  if (isDemo || !holding.value?.canEdit || summary.value?.status !== 'active' || loading.value || syncing.value) return;
  if (!linked.value) {
    dailyOpen.value = true;
    return;
  }
  syncing.value = true;
  try {
    const { items } = await syncMarket({ holdingId });
    const { message, variant } = syncFeedback(items);
    ui.showToast(message, variant, 4200);
    await loadDetail();
  } catch (error) {
    const limited = error instanceof ApiError && error.status === 429;
    ui.showToast(t(limited ? 'market.error.quota' : 'quotes.unconfirmed'), 'error', 5000);
  } finally {
    syncing.value = false;
  }
}

function openCreateEventModal(type: Exclude<HoldingEventType, 'buy_initial'>) {
  dailyOpen.value = false;
  editingEvent.value = null;
  eventType.value = type;
  eventModalOpen.value = true;
}

function openEditEventModal(item: EnrichedHoldingEvent) {
  editingEvent.value = item;
  eventModalOpen.value = true;
}

function eventLabel(event: EnrichedHoldingEvent) {
  return event.reinvest ? t('investment.reinvested') : holdingEventLabel(event.type);
}

function deletionPrompt(message: string, targets: EnrichedHoldingEvent[]) {
  const changes = accountReversals(targets)
    .map(({ name, cents }) => demoAwareLabel(name) + ' ' + formatSignedProfit(cents))
    .join(' · ');
  return changes ? message + ' ' + t('investment.reverse', { changes }) : message;
}

async function handleDeleteEvent(item: EnrichedHoldingEvent) {
  if (!holding.value || item.type === 'buy_initial') return;
  const label = eventLabel(item);
  const confirmed = await ui.confirm({
    title: t('holdingDetail.deleteEventTitle'),
    message: deletionPrompt(t('holdingDetail.deleteEventMsg', { date: item.occurredOn, type: label }), [item]),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    const targetHoldingId = holding.value.id;
    await deleteHoldingEvent(targetHoldingId, item.id);
    await loadDetail();
    undo.show({
      message: t('holdingDetail.deletedEventToast', { type: label })
        + (item.accountId ? ' ' + t('investment.reversed') : ''),
      onRestore: async () => {
        await restoreHoldingEvent(targetHoldingId, item.id);
        modals.notifyHoldingsChanged();
        await loadDetail();
      },
    });
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.deleteFailed'), 'error');
  }
}

async function openEditInfoModal() {
  if (!holding.value) return;
  await Promise.all([dict.loadInstitutions(), dict.loadMembers()]);
  infoForm.name = holding.value.name;
  infoForm.symbol = holding.value.symbol;
  infoForm.exchange = holding.value.exchange;
  infoForm.institutionId = holding.value.institutionId;
  infoForm.type = holding.value.type;
  infoForm.ownerUserId = holding.value.ownerUserId;
  infoForm.defaultAccountId = holding.value.defaultAccountId ?? null;
  infoForm.maturityOn = holding.value.maturityOn ?? '';
  infoForm.note = holding.value.note;
  infoError.value = '';
  infoConflict.value = false;
  infoModalOpen.value = true;
}

async function handleSaveInfo() {
  if (!holding.value) return;
  if (!validInstrumentField(infoForm.exchange)) {
    infoError.value = MESSAGES.invalidExchange;
    return;
  }
  infoError.value = '';
  infoConflict.value = false;
  infoSubmitting.value = true;
  try {
    await updateHolding(holding.value.id, {
      version: holding.value.version,
      name: infoForm.name.trim(),
      symbol: infoForm.symbol.trim(),
      exchange: infoForm.exchange.trim(),
      institutionId: infoForm.institutionId,
      type: infoForm.type,
      ownerUserId: infoForm.ownerUserId,
      ...(infoForm.defaultAccountId !== (holding.value.defaultAccountId ?? null)
        ? { defaultAccountId: infoForm.defaultAccountId } : {}),
      maturityOn: infoForm.type === 'fixed' ? infoForm.maturityOn : null,
      note: infoForm.note.trim(),
    });
    infoModalOpen.value = false;
    ui.showToast(MESSAGES.savedToast, 'success');
    await loadDetail();
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 409) infoConflict.value = true;
      infoError.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
    } else {
      infoError.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    infoSubmitting.value = false;
  }
}

async function handleDeleteHolding() {
  if (!holding.value) return;
  const target = holding.value;
  const displayName = demoAwareLabel(target.name);
  const confirmed = await ui.confirm({
    title: t('holdingDetail.deleteHoldingTitle'),
    message: deletionPrompt(t('holdingDetail.deleteHoldingMsg', { name: displayName }), events.value),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteHolding(target.id);
    undo.show({
      message: t('holdingDetail.deletedHoldingToast', { name: displayName })
        + (hasLinkedAccounts.value ? ' ' + t('investment.reversed') : ''),
      onRestore: async () => {
        await restoreHolding(target.id);
        modals.notifyHoldingsChanged();
        await router.replace(`/holdings/${target.id}`);
      },
    });
    await router.replace(backToList.value ?? holdingsRoute.value);
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.deleteFailed'), 'error');
  }
}

onMounted(() => {
  void loadDetail();
});
</script>

<template>
  <section class="stack-lg">
    <header class="page-header">
      <div class="row-wrap">
        <RouterLink :to="backToList ?? holdingsRoute">
          <el-button text>
            <ArrowLeft :size="16" :stroke-width="1.75" class="btn-ico" />
            {{ t(backToList ? 'holdings.listTitle' : 'nav.holdings') }}
          </el-button>
        </RouterLink>
        <div v-if="holding">
          <p class="eyebrow">
            {{ institutionLabel(holding.institutionName) }} · {{ holdingTypeLabel(holding.type) }}
            <span v-if="holding.symbol || holding.exchange" class="mono">
              · {{ [holding.exchange, holding.symbol].filter(Boolean).join(' / ') }}
            </span>
          </p>
          <div class="row-wrap">
            <h1 class="page-title">{{ demoAwareLabel(holding.name) }}</h1>
            <el-tag
              size="small"
              effect="light"
              round
              :type="summary?.status === 'settled' ? 'info' : 'primary'"
            >
              {{
                summary?.status === 'settled'
                  ? t('holdings.statusSettled')
                  : t('holdings.statusActive')
              }}
            </el-tag>
          </div>
        </div>
      </div>

      <div v-if="holding && holding.canEdit" class="row-wrap">
        <el-button size="small" plain @click="openEditInfoModal">
          <Pencil :size="14" :stroke-width="1.75" class="btn-ico" />
          {{ t('holdingDetail.editInfo') }}
        </el-button>
        <el-button size="small" type="danger" plain :disabled="blockedCashEntry" @click="handleDeleteHolding">
          <Trash2 :size="14" :stroke-width="1.75" class="btn-ico" />
          {{ t('holdingDetail.deleteProduct') }}
        </el-button>
      </div>
    </header>

    <el-alert
      v-if="loadError"
      type="error"
      :title="localizeMessage(loadError)"
      show-icon
      :closable="false"
    />

    <el-card v-else-if="loading && !holding" shadow="never">
      <el-skeleton :rows="6" animated />
    </el-card>

    <template v-else-if="holding && summary">
      <div class="metrics-grid-4">
        <div class="metric-card">
          <span class="metric-label">{{ t('holdingDetail.kpiMarket') }}</span>
          <AmountText :cents="summary.currentMarketCents" mode="plain" class="metric-value" />
          <span class="field-hint mono">{{ summary.settledOn ?? summary.lastValueUpdatedOn }}</span>
        </div>
        <div class="metric-card">
          <div class="metric-top gain-head">
            <span class="metric-label">{{ gainLabel }}</span>
            <el-button
              v-if="!isDemo && holding.canEdit && summary.status === 'active'"
              size="small" type="primary" plain :icon="linked ? RefreshCw : Pencil"
              :loading="syncing" :disabled="loading" :aria-label="syncing ? t('quotes.refreshing') : undefined"
              @click="updateGain"
            >
              {{ t(linked ? 'quotes.refreshOne' : 'quotes.manualUpdate') }}
            </el-button>
          </div>
          <template v-if="gainPoint?.gainCents != null">
            <AmountText :cents="gainPoint.gainCents" mode="holding-gain" class="metric-value" />
            <div class="row-wrap field-hint">
              <span v-if="gainPoint.returnPct != null">
                {{ t(interval ? 'position.intervalRate' : 'performance.rate') }}
                <span class="mono">{{ formatRate(gainPoint.returnPct) }}</span>
              </span>
              <span v-if="interval" class="field-hint">
                {{ gainPoint.fromDate }} – {{ gainPoint.date }}
              </span>
            </div>
          </template>
          <template v-else>
            <strong class="metric-value">—</strong>
            <span class="field-hint">
              {{ summary.status === 'settled' ? t('holdings.statusSettled')
                : todayPoint?.kind === 'initial' ? t('performance.initial') : t('performance.pending') }}
            </span>
          </template>
        </div>
        <div class="metric-card">
          <span class="metric-label">{{ t('holdingDetail.kpiGain') }}</span>
          <AmountText :cents="summary.cumulativeGainCents" mode="holding-gain" class="metric-value" />
          <span v-if="summary.cumulativeReturnPct != null" class="field-hint">
            {{ t('position.totalReturn') }}
            <span class="mono">{{ formatRate(summary.cumulativeReturnPct) }}</span>
          </span>
        </div>
        <div class="metric-card">
          <span class="metric-label">{{ t('investment.dividends') }}</span>
          <AmountText :cents="summary.totalDividendCents" mode="plain" class="metric-value" />
          <span class="field-hint">{{ t('position.inGain') }}</span>
        </div>
      </div>

      <MarketSummary
        v-if="!isDemo && summary.status === 'active' && holding.market"
        :market="holding.market" :type="holding.type" :symbol="holding.symbol" :can-edit="holding.canEdit"
      />

      <!-- Quick Action Bar -->
      <el-card v-if="holding.canEdit && summary.status === 'active'" shadow="never">
        <div class="row-wrap quick-actions">
          <el-button type="primary" @click="openCreateEventModal('buy_more')">
            <Plus :size="15" :stroke-width="2" class="btn-ico" />
            {{ holdingEventLabel('buy_more') }}
          </el-button>
          <el-button plain type="primary" @click="openCreateEventModal('valuation')">
            {{ holdingEventLabel('valuation') }}
          </el-button>
          <el-button plain @click="openCreateEventModal('dividend')">
            {{ holdingEventLabel('dividend') }}
          </el-button>
          <el-button plain @click="openCreateEventModal('redeem_part')">
            {{ holdingEventLabel('redeem_part') }}
          </el-button>
          <el-button plain type="warning" @click="openCreateEventModal('redeem_all')">
            {{ holdingEventLabel('redeem_all') }}
          </el-button>
        </div>
      </el-card>

      <el-card shadow="never">
        <HoldingTrend :points="points" />
      </el-card>

      <el-card shadow="never">
        <dl class="holding-facts">
          <div>
            <dt>{{ t('investment.bought') }}</dt>
            <dd><AmountText :cents="summary.totalBoughtCents" /></dd>
          </div>
          <div>
            <dt>{{ t('investment.redeemed') }}</dt>
            <dd><AmountText :cents="summary.totalRedeemedCents" /></dd>
          </div>
          <div>
            <dt>{{ t('investment.totalFees') }}</dt>
            <dd><AmountText :cents="summary.totalFeeCents" /></dd>
          </div>
          <div>
            <dt>{{ holding.type === 'usd_wealth' ? t('usd.balance') : unitLabel(holding.type, 'quantity') }}</dt>
            <dd class="mono">{{ summary.usdMarketCents != null ? formatUsd(summary.usdMarketCents) : summary.quantity ?? '—' }}</dd>
          </div>
          <div>
            <dt>{{ holding.type === 'usd_wealth' ? t('usd.lastRate') : unitLabel(holding.type, 'unitPrice') }}</dt>
            <dd class="mono">{{ summary.lastUsdCnyRate ?? summary.lastUnitPrice ?? '—' }}</dd>
          </div>
          <div>
            <dt>{{ t('holdingDetail.owner') }}</dt>
            <dd>
              {{ demoAwareLabel(holding.ownerNickname)
              }}{{ holding.ownerStatus === 'removed' ? t('common.removedSuffix') : '' }}
            </dd>
          </div>
          <div>
            <dt>{{ t('holdingDetail.firstBought') }}</dt>
            <dd class="mono">{{ holding.firstBoughtOn }}</dd>
          </div>
          <div>
            <dt>{{ t('investment.default') }}</dt>
            <dd>
              <RouterLink
                v-if="holding.defaultAccountId"
                :to="{ path: '/accounts', query: { accountId: holding.defaultAccountId } }"
                class="account-link"
              >
                {{ demoAwareLabel(holding.defaultAccountName, t('nav.accounts')) }}
                <span v-if="holding.defaultAccountArchived" class="field-hint">· {{ t('common.archived') }}</span>
              </RouterLink>
              <span v-else>—</span>
            </dd>
          </div>
          <div>
            <dt>{{ t('holdingDetail.lastValuation') }}</dt>
            <dd class="mono">{{ summary.lastValuationOn ?? '—' }}</dd>
          </div>
          <div v-if="holding.maturityOn">
            <dt>{{ t('holdingDetail.maturityDate') }}</dt>
            <dd class="mono">{{ holding.maturityOn }}</dd>
          </div>
          <div v-if="holding.note" class="note">
            <dt>{{ t('holdingDetail.note') }}</dt>
            <dd>{{ demoAwareLabel(holding.note) }}</dd>
          </div>
        </dl>
      </el-card>

      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <h2 class="section-title">{{ t('holdingDetail.eventsTitle') }}</h2>
            <el-tag size="small" type="info" effect="plain" round>
              {{ t('holdingDetail.eventsCount', { count: events.length }) }}
            </el-tag>
          </div>

          <table class="event-history">
            <thead>
              <tr>
                <th>{{ t('holdingDetail.colDate') }}</th>
                <th>{{ t('holdingDetail.colEventType') }}</th>
                <th>{{ holding.type === 'usd_wealth' ? t('usd.history') : unitLabel(holding.type, 'historyUnits') }}</th>
                <th class="numeric">{{ t('holdingDetail.colAmount') }}</th>
                <th class="numeric">{{ t('position.gainRate') }}</th>
                <th v-if="holding.canEdit" class="numeric">{{ t('common.actions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="{ event, point } in history" :key="event.id">
                <td class="event-date">
                  <span class="mono">{{ event.occurredOn }}</span>
                  <span v-if="event.provider" class="field-hint">
                    {{ t('quotes.autoHistory', { provider: t(`market.provider.${event.provider}`) }) }}
                  </span>
                  <span v-else class="field-hint">
                    {{ demoAwareLabel(event.createdByNickname)
                    }}{{ event.createdByStatus === 'removed' ? t('common.removedSuffix') : '' }}
                  </span>
                </td>
                <td class="event-type">
                  <el-tag
                    size="small"
                    round
                    :type="event.type === 'valuation' ? 'primary' : event.type === 'redeem_all' ? 'warning' : 'info'"
                  >
                    {{ eventLabel(event) }}
                  </el-tag>
                  <RouterLink
                    v-if="event.accountId"
                    :to="{ path: '/accounts', query: { accountId: event.accountId } }"
                    class="account-link field-hint"
                  >
                    {{ demoAwareLabel(event.accountName, t('nav.accounts')) }}
                    <span class="mono">{{ formatSignedProfit(investmentCashDelta(event)) }}</span>
                  </RouterLink>
                  <span v-if="event.accountId && holding.canEdit && !event.canEdit" class="field-hint blocked">
                    {{ t(event.accountArchived ? 'investment.reopen' : 'investment.ownerOnly') }}
                  </span>
                  <span v-if="!event.accountId && event.type !== 'valuation' && !event.reinvest" class="field-hint">
                    {{ t('investment.historical') }}
                  </span>
                </td>
                <td v-if="event.usdAmountCents != null" class="event-units">
                  <strong class="mono">{{ formatUsd(event.usdAmountCents) }}</strong>
                  <span class="field-hint mono">× {{ event.usdCnyRate }}</span>
                  <span v-if="event.usdFeeCents" class="field-hint">
                    {{ t('investment.feeShort') }} {{ formatUsd(event.usdFeeCents) }}
                  </span>
                </td>
                <td v-else class="event-units" :class="{ blank: event.quantity == null && event.unitPrice == null }">
                  <span v-if="event.quantity != null" class="field-hint">
                    {{ unitLabel(holding.type, 'units') }}
                    <strong class="mono">{{ event.type === 'redeem_part' ? '−' : '' }}{{ event.quantity }}</strong>
                  </span>
                  <span v-if="event.unitPrice != null" class="field-hint">
                    {{ unitLabel(holding.type, 'price') }}
                    <strong class="mono">{{ event.unitPrice }}</strong>
                  </span>
                  <span v-if="event.quantity == null && event.unitPrice == null">—</span>
                </td>
                <td class="event-amount numeric">
                  <AmountText :cents="event.amountCents" class="event-amt" />
                  <span v-if="event.feeCents" class="field-hint">
                    {{ t('investment.feeShort') }} <span class="mono">{{ formatMoney(event.feeCents) }}</span>
                  </span>
                </td>
                <td class="event-gain numeric" :class="{ blank: point?.gainCents == null }">
                  <template v-if="point?.gainCents != null">
                    <span v-if="point.kind === 'interval'" class="field-hint">
                      {{ t('performance.interval') }} · {{ point.fromDate }} – {{ point.date }}
                    </span>
                    <span v-else class="field-hint">{{ t('performance.daily') }}</span>
                    <div class="row-wrap gain-values">
                      <AmountText :cents="point.gainCents" mode="holding-gain" />
                      <span v-if="point.returnPct != null" class="mono field-hint">
                        {{ formatRate(point.returnPct) }}
                      </span>
                    </div>
                  </template>
                  <span v-else>—</span>
                </td>
                <td v-if="holding.canEdit" class="numeric event-buttons">
                  <div v-if="event.canEdit" class="event-actions">
                    <el-button
                      text
                      circle
                      size="small"
                      :aria-label="t('holdingDetail.editEventTitle', { type: eventLabel(event) })"
                      @click="openEditEventModal(event)"
                    >
                      <Pencil :size="15" :stroke-width="1.75" />
                    </el-button>
                    <el-button
                      v-if="event.type !== 'buy_initial'"
                      text
                      circle
                      size="small"
                      type="danger"
                      :aria-label="t('common.delete')"
                      @click="handleDeleteEvent(event)"
                    >
                      <Trash2 :size="15" :stroke-width="1.75" />
                    </el-button>
                  </div>
                  <span v-else class="field-hint">{{ t('common.readOnly') }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </el-card>
    </template>

    <DailyGainDialog
      v-if="dailyOpen && holding" :holding="holding"
      @close="dailyOpen = false" @saved="loadDetail()" @value="openCreateEventModal('valuation')"
    />
    <HoldingEventDialog
      v-if="holding && eventModalOpen"
      v-model="eventModalOpen"
      :holding="holding"
      :initial-type="eventType"
      :events="events"
      :editing="editingEvent"
      @saved="loadDetail"
      @refresh="loadDetail"
    />

    <!-- Edit Holding Info ElDialog -->
    <AppDialog
      :busy="infoSubmitting"
      v-model="infoModalOpen"
      :title="t('holdingDetail.editInfoTitle')"
      width="500px"
      align-center
      destroy-on-close
      class="responsive-dialog holding-dialog"
    >
      <div class="stack-md">
        <FieldErrors :summary="infoError" />

        <div v-if="infoConflict">
          <el-button
            size="small"
            plain
            type="primary"
            @click="infoModalOpen = false; loadDetail()"
          >
            <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
            {{ t('common.refreshLatest') }}
          </el-button>
        </div>

        <el-form label-position="top" @submit.prevent="handleSaveInfo">
          <el-form-item :label="t('holdingCreate.nameLabel')" required>
            <el-input v-model="infoForm.name" :maxlength="MAX_HOLDING_NAME_LENGTH" />
          </el-form-item>

          <div class="form-grid form-grid-2">
            <el-form-item :label="t('holdingCreate.instLabel')" required>
              <el-select v-model="infoForm.institutionId" style="width: 100%">
                <el-option
                  v-for="inst in dict.institutions"
                  :key="inst.id"
                  :label="institutionLabel(inst.name)"
                  :value="inst.id"
                />
              </el-select>
            </el-form-item>

            <el-form-item :label="t('holdingCreate.typeLabel')" required>
              <HoldingTypeSelect v-model="infoForm.type" editing />
            </el-form-item>
          </div>

          <p
            v-if="holding && summary?.quantity && (holding.type === 'gold') !== (infoForm.type === 'gold')"
            class="field-hint"
            role="status"
          >
            {{ t('gold.changeType') }}
          </p>
          <HoldingInstrumentFields
            v-model:symbol="infoForm.symbol"
            v-model:exchange="infoForm.exchange"
            :type="infoForm.type"
            :has-units="!!summary?.quantity"
            :settled="summary?.status === 'settled'"
          />

          <el-form-item :label="t('holdingCreate.ownerLabel')" required>
            <el-select
              v-model="infoForm.ownerUserId"
              :disabled="ownerLocked"
              style="width: 100%"
              @change="resetDefaultForOwner"
            >
              <el-option
                v-for="member in dict.members"
                :key="member.id"
                :label="`${demoAwareLabel(member.nickname)}${member.status === 'removed' ? t('common.removedSuffix') : ''}`"
                :value="member.id"
                :disabled="member.status === 'removed' && member.id !== holding?.ownerUserId"
              />
            </el-select>
            <span v-if="ownerLocked" class="field-hint">{{ t('investment.locked') }}</span>
            <span v-else-if="holding?.defaultAccountId && infoForm.ownerUserId !== holding.ownerUserId" class="field-hint">
              {{ t('investment.ownerChanged') }}
            </span>
          </el-form-item>

          <InvestmentAccountField
            v-if="holding && infoModalOpen"
            v-model="infoForm.defaultAccountId"
            purpose="default"
            :owner-user-id="infoForm.ownerUserId"
            :holding="infoForm.ownerUserId === holding.ownerUserId ? holding : undefined"
          />

          <el-form-item
            v-if="infoForm.type === 'fixed'"
            :label="t('holdingDetail.maturityDate')"
            required
          >
            <el-date-picker
              v-model="infoForm.maturityOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
            />
          </el-form-item>

          <el-form-item :label="t('holdingDetail.note')">
            <el-input v-model="infoForm.note" maxlength="50" clearable />
          </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <div class="row-wrap justify-end">
          <el-button @click="infoModalOpen = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="infoSubmitting" @click="handleSaveInfo">
            {{ t('common.save') }}
          </el-button>
        </div>
      </template>
    </AppDialog>
  </section>
</template>

<style scoped>
.page-header {
  overflow-wrap: anywhere;
}

.gain-head {
  flex-wrap: wrap;
  gap: 0.3rem;
}

.btn-ico {
  margin-right: 4px;
}

.event-amt {
  font-size: 14px;
  font-weight: 700;
}

.event-actions {
  display: inline-flex;
}

.justify-end {
  justify-content: flex-end;
}

.quick-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.holding-facts {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem;
  margin: 0;
  overflow-wrap: anywhere;
}

.holding-facts dt {
  color: var(--color-muted);
  font-size: 12px;
}

.holding-facts dd {
  margin: 0.3rem 0 0;
  font-size: 14px;
  font-weight: 600;
}

.holding-facts .note {
  grid-column: 1 / -1;
}

.event-history {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  line-height: 1.55;
}

.event-history th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  background: var(--color-surface-low);
  color: var(--color-muted);
}

.event-history th,
.event-history td {
  padding: 0.7rem 0.5rem;
}

.event-history tr + tr {
  border-top: 1px solid var(--color-divider);
}

.event-history .numeric {
  text-align: right;
}

.event-type, .event-date, .event-buttons {
  width: 1%;
  white-space: nowrap;
}

.event-history .field-hint {
  display: block;
  overflow-wrap: anywhere;
}

.event-history .blocked { white-space: normal; }
.account-link { color: var(--color-accent); }
.event-history .account-link {
  white-space: normal;
  margin-top: 0.25rem;
}

.event-type :deep(.el-tag) {
  max-width: 100%;
  height: auto;
  min-height: 20px;
  white-space: normal;
  line-height: 1.4;
}

.account-link:hover { text-decoration: underline; }
.event-history .account-link .mono { display: block; }

@media (min-width: 1140px) {
  .event-history .event-type { width: 18%; }
}

.event-units strong {
  color: var(--color-ink);
}

.gain-values {
  justify-content: flex-end;
  row-gap: 0;
}

@media (max-width: 1139px) {
  .event-history,
  .event-history tbody {
    display: block;
  }

  .event-history tr {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;
    padding: 0.8rem 0;
  }

  .event-history thead,
  .event-history .blank {
    display: none;
  }

  .event-history td {
    padding: 0;
    width: auto;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .event-type,
  .event-amount {
    grid-row: 1;
  }

  .event-amount,
  .event-gain,
  .event-buttons {
    grid-column: 2;
    justify-self: end;
  }

  .event-units {
    grid-column: 1;
  }

  .event-buttons {
    grid-row: 2;
  }

  .event-gain {
    grid-row: 3;
  }
}

@media (max-width: 1023px) {
  .holding-facts {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .metric-card {
    padding: 0.85rem;
  }

  .metric-value {
    font-size: clamp(14px, 4vw, 20px);
    line-height: 1.3;
  }
}
</style>
