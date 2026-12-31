<script setup lang="ts">
import AppDialog from '../common/AppDialog.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  MESSAGES,
  centsToDecimalString,
  convertForeignCents,
  formatISODate,
  holdingEventCurrency,
  isUsdCnyRate,
  isWealthType,
  replayHoldingEvents,
  resolveHoldingCurrency,
  unitValueCents,
  validateEditHoldingEvent,
  validateNewHoldingEvent,
  type CurrencyCode,
  type HoldingEventType,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { isDemo } from '../../demo-mode';
import NavPreviewPanel from './NavPreviewPanel.vue';
import {
  createHoldingEvent,
  fetchHoldingDetail,
  updateHoldingEvent,
  type EnrichedHolding,
  type EnrichedHoldingEvent,
} from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, holdingEventLabel, unitLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';
import FieldErrors from '../common/FieldErrors.vue';
import InvestmentFundingFields from './InvestmentFundingFields.vue';
import ValuationMethod from './ValuationMethod.vue';
import UsdAmountField from './UsdAmountField.vue';
import UsdRateField from './UsdRateField.vue';

type NewEventType = Exclude<HoldingEventType, 'buy_initial'>;
const open = defineModel<boolean>({ required: true });
const props = defineProps<{
  holding: EnrichedHolding;
  initialType: NewEventType;
  initialUnits?: boolean;
  quick?: boolean;
  events?: EnrichedHoldingEvent[];
  editing?: EnrichedHoldingEvent | null;
}>();
const emit = defineEmits<{ saved: []; refresh: [] }>();
const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();
const { t } = useI18n();
const {
  currencyCode,
  currencySymbol,
  currencySymbolFor,
  amountInputMode,
  amountPlaceholder,
  formatMoney,
  formatCurrency,
} = useMoney();
const choices: NewEventType[] = ['buy_more', 'valuation', 'dividend', 'redeem_part', 'redeem_all'];
const loading = ref(!props.events);
const loadFailed = ref(false);
const submitting = ref(false);
const conflict = ref(false);
const errorMessage = ref('');
const mutationId = crypto.randomUUID();
const history = ref<EnrichedHoldingEvent[]>(props.events ?? []);
const latestHolding = ref(props.holding);
const cashChoice = ref(props.editing?.accountId ?? null);
const selected = ref(props.initialType);
const type = computed(() => props.editing?.type ?? selected.value);
const funding = ref<InstanceType<typeof InvestmentFundingFields>>();
const holdingCurrency = computed<CurrencyCode>(() =>
  resolveHoldingCurrency(latestHolding.value, currencyCode.value),
);
const isForeign = computed(() => holdingCurrency.value !== currencyCode.value);
const entryCurrency = computed(() => props.editing
  ? holdingEventCurrency(props.editing, currencyCode.value, holdingCurrency.value)
  : holdingCurrency.value);
const needsFx = computed(() => entryCurrency.value !== currencyCode.value);
const usdCnyRate = ref(props.editing?.usdCnyRate ?? '');
const date = ref(props.editing?.occurredOn ?? auth.today);
const canSettle = computed(() => (!needsFx.value || isUsdCnyRate(usdCnyRate.value)) &&
  (type.value === 'valuation' || funding.value?.canSave));
const amount = ref(props.editing && props.editing.unitPrice == null
  ? centsToDecimalString(props.editing.usdAmountCents ?? props.editing.amountCents, entryCurrency.value)
  : '');
const quantity = ref(props.editing?.quantity ?? '');
const unitPrice = ref(props.editing?.unitPrice ?? '');
const unitsMode = ref(props.editing
  ? props.editing.unitPrice != null
  : props.holding.summary.quantity != null || !!props.initialUnits);
const panel = ref<InstanceType<typeof NavPreviewPanel>>();
const appliedDate = ref('');
function applyNav() {
  const quote = panel.value?.quote;
  if (!quote || quote.date < latestHolding.value.firstBoughtOn || quote.date > auth.today) return;
  date.value = quote.date;
  appliedDate.value = quote.date;
  unitPrice.value = quote.unitPrice;
}
watch(date, (next) => {
  if (appliedDate.value && next !== appliedDate.value) {
    appliedDate.value = '';
    unitPrice.value = '';
  }
});
const byUnit = computed(() => type.value === 'valuation' && unitsMode.value);
const records = computed(() => history.value.map((event) => ({ ...event, deletedAt: null })));

// Backdated entries use the balance at their effective date and same-day sequence.
const priorQuantity = computed(() => {
  const seq = props.editing?.seq ?? Infinity;
  const before = records.value.filter((event) =>
    event.id !== props.editing?.id &&
    (event.occurredOn < date.value || (event.occurredOn === date.value && event.seq < seq)),
  );
  return replayHoldingEvents(before, currencyCode.value, holdingCurrency.value).quantity;
});
const startTracking = computed(() => byUnit.value && priorQuantity.value == null);
const navProvider = computed(() => {
  const { type, market, chinaWealthRegCode } = latestHolding.value;
  if (isDemo || props.editing || !startTracking.value || market?.mode !== 'missing_units') return;
  if (type === 'fund' && market.provider === 'eastmoney') return 'eastmoney';
  if (isWealthType(type) && market.provider === 'banks' && latestHolding.value.bankProvider && latestHolding.value.salesCode) return 'banks';
  if (isWealthType(type) && market.provider === 'chinawealth' && chinaWealthRegCode) return 'chinawealth';
});
const needsQuantity = computed(() => {
  if (type.value === 'buy_initial') return props.editing?.quantity != null;
  if (type.value === 'dividend') return !!funding.value?.reinvest && priorQuantity.value != null;
  if (type.value === 'buy_more' || type.value === 'redeem_part') return priorQuantity.value != null;
  return startTracking.value;
});
const quantityLabel = computed(() => {
  const product = latestHolding.value.type;
  if (type.value === 'buy_initial') return unitLabel(product, 'firstQuantity');
  if (type.value === 'dividend') return t(product === 'gold' ? 'gold.reinvestQuantity' : 'investment.reinvestQuantity');
  if (type.value === 'buy_more') return unitLabel(product, 'unitsAdded');
  if (type.value === 'redeem_part') return unitLabel(product, 'unitsSold');
  return unitLabel(product, 'quantity');
});
const amountLabel = computed(() => {
  const params = { currency: entryCurrency.value };
  switch (type.value) {
    case 'buy_initial': return t('holdingCreate.initialAmountLabel', params);
    case 'buy_more': return t('holdings.buyMoreAmountLabel', params);
    case 'dividend': return t('investment.dividendGross', params);
    case 'valuation': return t('holdings.valuationAmountLabel', params);
    default: return t('investment.redemptionGross', params);
  }
});
const foreignPreview = computed(() => unitValueCents(
  priorQuantity.value ?? quantity.value.trim(), unitPrice.value.trim(), entryCurrency.value,
));
const convertedPreview = computed(() => {
  if (foreignPreview.value == null) return null;
  if (!needsFx.value) return foreignPreview.value;
  return convertForeignCents(foreignPreview.value, usdCnyRate.value, currencyCode.value);
});
const backdated = computed(() => records.value.some((item) =>
  item.id !== props.editing?.id && item.type === 'valuation' &&
  (item.occurredOn > date.value ||
    (item.occurredOn === date.value && item.seq > (props.editing?.seq ?? Infinity))),
));

async function loadHistory() {
  loading.value = true;
  loadFailed.value = false;
  errorMessage.value = '';
  try {
    const detail = await fetchHoldingDetail(props.holding.id);
    history.value = detail.events;
    latestHolding.value = detail.holding;
    auth.setToday(detail.today);
    date.value = detail.today;
    unitsMode.value = detail.summary.quantity != null || !!props.initialUnits;
  } catch (error) {
    loadFailed.value = true;
    errorMessage.value = error instanceof ApiError ? error.message : t('holdingDetail.loadError');
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!props.events) void loadHistory();
});

watch(selected, () => {
  amount.value = '';
  unitPrice.value = '';
  quantity.value = '';
  appliedDate.value = '';
  unitsMode.value = priorQuantity.value != null || !!props.initialUnits;
  errorMessage.value = '';
});

watch([unitsMode, date], () => {
  if (!conflict.value) errorMessage.value = '';
});

async function save() {
  if (loading.value || loadFailed.value || submitting.value || conflict.value || !canSettle.value) return;
  errorMessage.value = '';
  if (byUnit.value && !unitPrice.value.trim()) {
    errorMessage.value = MESSAGES.invalidUnitPrice;
    return;
  }
  if (needsQuantity.value && !quantity.value.trim()) {
    errorMessage.value = MESSAGES.quantityRequired;
    return;
  }
  const context = {
    holding: latestHolding.value,
    existingEvents: records.value,
    today: auth.today,
    currency: currencyCode.value,
  };
  const fields = {
    ...(type.value === 'valuation' ? {} : funding.value?.payload),
    usdCnyRate: needsFx.value ? usdCnyRate.value.trim() : undefined,
    occurredOn: date.value,
    amount: byUnit.value ? '' : amount.value.trim(),
    unitPrice: byUnit.value ? unitPrice.value.trim() : null,
    quantity: needsQuantity.value ? quantity.value.trim() : null,
  };
  const errors = props.editing
    ? validateEditHoldingEvent({ ...context, ...fields, targetEventId: props.editing.id })
    : validateNewHoldingEvent({ ...context, draft: { ...fields, type: selected.value } });
  if (errors.length) {
    errorMessage.value = errors[0]!.message;
    return;
  }

  submitting.value = true;
  try {
    const payload = { ...fields, amount: byUnit.value ? undefined : fields.amount };
    if (props.editing) {
      await updateHoldingEvent(props.holding.id, props.editing.id, {
        ...payload,
        version: props.editing.version,
      });
    } else {
      await createHoldingEvent(props.holding.id, {
        ...payload,
        id: mutationId,
        type: selected.value,
        quantity: fields.quantity ?? undefined,
        unitPrice: fields.unitPrice ?? undefined,
      });
    }
    ui.showToast(MESSAGES.savedToast, 'success');
    emit('saved');
    open.value = false;
  } catch (error) {
    if (error instanceof ApiError) {
      conflict.value = error.status === 409;
      errorMessage.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
    } else {
      errorMessage.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppDialog
    :busy="submitting"
    v-model="open"
    width="480px"
    align-center
    destroy-on-close
    class="responsive-dialog holding-dialog"
    :close-on-click-modal="!submitting"
  >
    <template #header>
      <div class="row-wrap">
        <h3 class="section-title event-title">
          {{
            quick
              ? demoAwareLabel(latestHolding.name)
              : editing
                ? t('holdingDetail.editEventTitle', { type: holdingEventLabel(type) })
                : holdingEventLabel(type)
          }}
        </h3>
        <el-tag v-if="isForeign" size="small" type="success" effect="plain" round class="mono">
          {{ entryCurrency }}
        </el-tag>
      </div>
      <p class="field-hint">
        {{ t('holdings.quickEventCurrent', { amount: formatMoney(latestHolding.summary.currentMarketCents) }) }}
        <template v-if="latestHolding.summary.usdMarketCents != null">
          · {{ t('usd.balance', { currency: holdingCurrency }) }}
          {{ formatCurrency(latestHolding.summary.usdMarketCents, holdingCurrency) }}
        </template>
      </p>
    </template>

    <el-skeleton v-if="loading" :rows="4" animated />
    <div v-else class="stack-sm">
      <FieldErrors :summary="errorMessage" :holding-type="latestHolding.type" />
      <el-button v-if="loadFailed" @click="loadHistory">{{ t('common.refreshLatest') }}</el-button>
      <el-button v-else-if="conflict" @click="open = false; emit('refresh')">
        {{ t('common.refreshLatest') }}
      </el-button>
      <el-form v-else label-position="top" :disabled="submitting" @submit.prevent="save">
        <el-form-item v-if="quick" :label="t('holdingDetail.colEventType')">
          <el-select v-model="selected">
            <el-option v-for="key in choices" :key="key" :label="holdingEventLabel(key)" :value="key" />
          </el-select>
        </el-form-item>

        <el-form-item :label="t('holdings.eventDate')" required>
          <el-date-picker
            v-model="date"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            :clearable="false"
            :disabled-date="(value: Date) => formatISODate(value) > auth.today"
          />
        </el-form-item>

        <UsdRateField
          v-if="needsFx"
          v-model="usdCnyRate"
          :nav="appliedDate && byUnit ? panel?.quote : undefined"
          :from-currency="holdingCurrency"
          :saved="!!editing"
          :past="date < auth.today"
        />
        <ValuationMethod v-if="type === 'valuation'" v-model="unitsMode" :type="latestHolding.type" />
        <template v-if="navProvider">
          <NavPreviewPanel
            ref="panel"
            :provider="navProvider"
            :symbol="navProvider === 'banks' ? latestHolding.salesCode ?? '' : latestHolding.symbol"
            :bank="latestHolding.bankProvider"
            :institution-id="latestHolding.institutionId"
            :exchange="latestHolding.exchange"
            :registration="latestHolding.chinaWealthRegCode"
            :currency="holdingCurrency === 'USD' ? 'USD' : 'CNY'"
          />
          <div v-if="panel?.quote" class="nav-action">
            <span v-if="panel.quote.date < latestHolding.firstBoughtOn" class="field-hint">{{ t('quotes.beforePurchase') }}</span>
            <el-button v-else size="small" type="primary" plain @click="applyNav">{{ t('quotes.applyNav') }}</el-button>
          </div>
        </template>

        <div v-if="priorQuantity != null && type !== 'dividend'" class="row-between unit-summary">
          <span class="field-hint">{{ unitLabel(latestHolding.type, 'available') }}</span>
          <strong class="mono">{{ priorQuantity }}</strong>
        </div>

        <el-form-item v-if="needsQuantity && type !== 'dividend'" :label="quantityLabel" required>
          <el-input v-model="quantity" inputmode="decimal" class="mono" :placeholder="t('position.precision')" />
          <span v-if="startTracking" class="field-hint">{{ unitLabel(latestHolding.type, 'setUnits') }}</span>
        </el-form-item>

        <template v-if="byUnit">
          <el-form-item :label="unitLabel(latestHolding.type, 'unitPrice', entryCurrency)" required>
            <el-input v-model="unitPrice" inputmode="decimal" class="mono" :placeholder="t('position.precision')" @input="appliedDate = ''">
              <template #prefix><span class="mono">{{ currencySymbolFor(entryCurrency) }}</span></template>
            </el-input>
          </el-form-item>
          <div class="row-between unit-summary" aria-live="polite">
            <template v-if="needsFx">
              <span class="field-hint">
                {{ t('usd.foreignUnitPreview', { currency: holdingCurrency }) }}
                <strong class="mono">{{ foreignPreview == null ? '—' : formatCurrency(foreignPreview, holdingCurrency) }}</strong>
              </span>
              <span class="field-hint">
                {{ t('usd.baseConvertedPreview', { to: currencyCode }) }}
                <strong class="mono">{{ convertedPreview == null ? '—' : formatMoney(convertedPreview) }}</strong>
              </span>
            </template>
            <template v-else>
              <span class="field-hint">{{ t('position.preview') }}</span>
              <strong class="mono">{{ convertedPreview == null ? '—' : formatMoney(convertedPreview) }}</strong>
            </template>
          </div>
        </template>
        <UsdAmountField
          v-else-if="needsFx"
          v-model="amount"
          :currency="holdingCurrency"
          :label="amountLabel"
          :rate="usdCnyRate"
          required
        />
        <el-form-item v-else :label="amountLabel" required>
          <el-input
            v-model="amount"
            :inputmode="amountInputMode"
            :placeholder="amountPlaceholder"
            class="mono"
          >
            <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
          </el-input>
        </el-form-item>

        <InvestmentFundingFields
          v-if="type !== 'valuation'"
          :key="type"
          ref="funding"
          v-model:cash-choice="cashChoice"
          :type="type"
          :amount="amount"
          :usd-cny-rate="needsFx ? usdCnyRate : undefined"
          :input-currency="entryCurrency"
          :date="date"
          :owner-user-id="latestHolding.ownerUserId"
          :owner-name="latestHolding.ownerNickname"
          :holding="latestHolding"
          :editing="editing"
        />
        <el-form-item v-if="type === 'dividend' && needsQuantity" :label="quantityLabel" required>
          <el-input v-model="quantity" inputmode="decimal" class="mono" :placeholder="t('position.precision')" />
        </el-form-item>
        <p v-if="type === 'valuation' && latestHolding.market?.mode === 'ready'" class="field-hint">
          {{ t('quotes.priority') }}
        </p>
        <el-button
          v-if="type === 'valuation' && !editing && !byUnit && !amount.trim() && latestHolding.market?.mode === 'missing_units'"
          link
          type="primary"
          @click="unitsMode = true"
        >
          {{ t(latestHolding.type === 'gold' ? 'gold.unitPrompt' : 'quotes.unitPrompt') }}
        </el-button>
        <p v-if="type === 'redeem_all'" class="field-hint">{{ unitLabel(latestHolding.type, 'fullRedemption') }}</p>
        <el-alert
          v-if="backdated"
          type="warning"
          :title="needsQuantity ? unitLabel(latestHolding.type, 'changes') : t('position.backdated')"
          show-icon
          :closable="false"
        />
      </el-form>
    </div>

    <template #footer>
      <div class="row-wrap dialog-foot">
        <el-button
          v-if="quick"
          link
          type="primary"
          class="detail-link"
          @click="open = false; router.push(`/holdings/${holding.id}`)"
        >
          {{ t('holdings.goToDetail') }}
        </el-button>
        <el-button @click="open = false">{{ t('common.cancel') }}</el-button>
        <el-button
          type="primary"
          :disabled="loading || loadFailed || conflict || !canSettle"
          :loading="submitting"
          @click="save"
        >
          {{ t(quick ? 'common.confirmSave' : 'common.save') }}
        </el-button>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.nav-action { margin: -0.4rem 0 1rem; }
.event-title {
  overflow-wrap: anywhere;
}

.unit-summary {
  margin-bottom: 0.9rem;
  padding: 0.65rem 0.85rem;
  background: var(--color-canvas);
  border-radius: var(--radius-control);
  color: var(--color-ink);
  flex-wrap: wrap;
}

.el-form-item .field-hint {
  line-height: 1.5;
  margin-top: 0.45rem;
}

.dialog-foot {
  justify-content: flex-end;
}

.dialog-foot :deep(.el-button + .el-button) {
  margin-left: 0;
}

.detail-link {
  margin-right: auto;
}
</style>
