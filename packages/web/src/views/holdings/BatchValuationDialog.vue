<script setup lang="ts">
import AppDialog from '../../components/common/AppDialog.vue';
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import {
  convertForeignCents,
  formatISODate,
  isIsoDate,
  normalizeAmountText,
  resolveHoldingCurrency,
  toCents,
  unitValueCents,
  isUsdCnyRate,
  MESSAGES,
  validateValuationAmount,
  type CurrencyCode,
  type HoldingReturnPoint,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import {
  batchValuateHoldings,
  fetchHoldingPerformance,
  type EnrichedHolding,
} from '../../api/holdings';
import { useI18n } from '../../i18n';
import UsdRateField from '../../components/business/UsdRateField.vue';
import { demoAwareLabel, institutionLabel, localizeMessage } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useUiStore } from '../../stores/ui';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ holdings: EnrichedHolding[]; today: string; hidden?: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const { t } = useI18n();
const {
  currencyCode,
  formatMoney,
  formatCurrency,
  formatSignedProfit,
  amountInputModeFor,
  amountPlaceholderFor,
} = useMoney();
const ui = useUiStore();

type Mode = 'amount' | 'unitPrice';
interface Draft {
  holding: EnrichedHolding;
  mode: Mode;
  amount: string;
  unitPrice: string;
}
const date = ref(props.today);
const drafts = ref<Draft[]>([]);
const ratesByCurrency = reactive<Partial<Record<CurrencyCode, string>>>({});
const foreignCurrencies = computed<CurrencyCode[]>(() => {
  const set = new Set<CurrencyCode>();
  for (const item of drafts.value) {
    const cur = resolveHoldingCurrency(item.holding, currencyCode.value);
    if (cur !== currencyCode.value) set.add(cur);
  }
  return Array.from(set);
});
const saving = ref(false);
const serverError = ref('');
const history = shallowRef<Map<string, HoldingReturnPoint[]> | null>(null);
const fetching = ref(false);
const historyFailed = ref(false);
const validDate = computed(() => isIsoDate(date.value) && date.value <= props.today);
const backdated = computed(() => validDate.value && date.value < props.today);
let session = 0;

watch(open, (visible) => {
  session++;
  if (!visible) return;
  date.value = props.today;
  for (const key of Object.keys(ratesByCurrency) as CurrencyCode[]) {
    delete ratesByCurrency[key];
  }
  serverError.value = '';
  fetching.value = historyFailed.value = false;
  history.value = null;
  // Retain the versions the user saw when editing, even if the overview reloads.
  drafts.value = props.holdings
    .filter((item) => item.canEdit && item.summary.status === 'active')
    .map((holding) => ({
      holding,
      mode: holding.summary.quantity ? 'unitPrice' : 'amount',
      amount: '',
      unitPrice: '',
    }));
}, { immediate: true });

async function loadHistory() {
  const request = session;
  historyFailed.value = false;
  fetching.value = true;
  try {
    const { items } = await fetchHoldingPerformance();
    if (request === session) {
      history.value = new Map(items.map((item) => [item.holdingId, item.points]));
    }
  } catch {
    if (request === session) historyFailed.value = true;
  } finally {
    if (request === session) fetching.value = false;
  }
}

watch(date, () => {
  serverError.value = '';
  if (backdated.value && !history.value && !fetching.value &&
      drafts.value.some((draft) => draft.holding.summary.quantity)) {
    void loadHistory();
  }
});

function disableDate(value: Date) {
  const iso = formatISODate(value);
  return iso > props.today || !drafts.value.some(({ holding }) => holding.firstBoughtOn <= iso);
}

// Use the recorded quantity on the selected date. Today's units are unsafe after a purchase or sale.
const rows = computed(() => drafts.value.map((draft) => {
  const { holding, mode } = draft;
  const gold = holding.type === 'gold';
  const currency = resolveHoldingCurrency(holding, currencyCode.value);
  const isForeign = currency !== currencyCode.value;
  const rate = isForeign ? (ratesByCurrency[currency] ?? '') : '';
  const basePriceLabel = t(gold ? 'gold.price' : 'batch.price');
  const priceLabel = isForeign ? t('usd.batchPrice', { label: basePriceLabel, currency }) : basePriceLabel;
  const marketLabel = isForeign ? t('usd.batch', { currency }) : t('batch.market');
  const beforeBuy = validDate.value && date.value < holding.firstBoughtOn;
  const quantity = backdated.value
    ? history.value?.get(holding.id)?.findLast((point) => point.date <= date.value)?.quantity
    : holding.summary.quantity;
  const input = draft[mode].trim();
  let error = '';
  let preview: number | null = null;
  let foreignPreview: number | null = null;
  if (beforeBuy) {
    error = t('batch.beforeBuy', { date: holding.firstBoughtOn });
  } else if (mode === 'unitPrice' && !quantity && !fetching.value && !historyFailed.value) {
    error = t(gold ? 'gold.needQuantity' : 'batch.needQuantity');
  } else if (input && mode === 'unitPrice' && quantity) {
    const computedCents = unitValueCents(quantity, input, currency);
    if (computedCents === null) {
      error = t(gold ? 'gold.invalidPrice' : 'batch.invalidPrice');
    } else if (isForeign) {
      foreignPreview = computedCents;
      preview = convertForeignCents(computedCents, rate, currencyCode.value);
      if (preview === null) {
        error = localizeMessage(isUsdCnyRate(rate) ? MESSAGES.usdConversionRange : MESSAGES.usdRateInvalid);
      }
    } else {
      preview = computedCents;
    }
  } else if (input && mode === 'amount') {
    error = localizeMessage(validateValuationAmount(input, currency));
    if (!error) {
      const cents = toCents(normalizeAmountText(input));
      if (isForeign) {
        foreignPreview = cents;
        preview = convertForeignCents(cents, rate, currencyCode.value);
        if (preview == null) {
          error = localizeMessage(isUsdCnyRate(rate) ? MESSAGES.usdConversionRange : MESSAGES.usdRateInvalid);
        }
      } else preview = cents;
    }
  }
  const change = preview !== null && !backdated.value
    ? preview - holding.summary.currentMarketCents
    : null;
  return {
    holding,
    draft,
    currency,
    isForeign,
    rate,
    input,
    quantity,
    priceLabel,
    marketLabel,
    error,
    preview,
    foreignPreview,
    change,
    beforeBuy,
  };
}));

const entered = computed(() => rows.value.filter(({ input }) => input !== ''));
const ready = computed(() =>
  validDate.value && entered.value.length > 0 && entered.value.length <= 100 &&
  entered.value.every(({ preview, error }) => preview !== null && !error),
);

async function save() {
  if (saving.value || !ready.value) return;
  const batch = entered.value;
  saving.value = true;
  serverError.value = '';
  try {
    await batchValuateHoldings({
      occurredOn: date.value,
      items: batch.map(({ holding, draft, input, isForeign, rate }) => ({
        holdingId: holding.id,
        version: holding.version,
        usdCnyRate: isForeign ? rate.trim() : undefined,
        [draft.mode]: input,
      })),
    });
    open.value = false;
    ui.showToast(t('batch.saved'), 'success');
    emit('saved');
  } catch (error) {
    if (error instanceof ApiError) {
      const field = error.fieldErrors[0];
      const index = field?.field.match(/^items\.(\d+)/)?.[1];
      const row = index ? batch[Number(index)] : undefined;
      const reason = error.status === 409 ? t('batch.conflict') : localizeMessage(field?.message || error.message);
      serverError.value = row ? demoAwareLabel(row.holding.name) + ' · ' + reason : reason;
    } else {
      serverError.value = t('common.saveFailed');
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppDialog
    :busy="saving"
    v-model="open"
    :title="t('batch.title')"
    width="min(800px, 95vw)"
    class="responsive-dialog"
    align-center
    destroy-on-close
    :close-on-click-modal="false"
  >
    <div class="stack-sm">
      <div class="row-between batch-date">
        <label for="batch-date">{{ t('batch.date') }} · {{ currencyCode }}</label>
        <el-date-picker
          id="batch-date"
          v-model="date"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false"
          :disabled="saving"
          :disabled-date="disableDate"
          style="width: 158px; max-width: 100%"
        />
      </div>
      <span class="field-hint">{{ t('batch.hint') }}</span>
      <el-form v-if="foreignCurrencies.length && open" label-position="top" :disabled="saving" @submit.prevent>
        <UsdRateField
          v-for="cur in foreignCurrencies"
          :key="cur"
          :model-value="ratesByCurrency[cur] ?? ''"
          :from-currency="cur"
          :past="backdated"
          @update:model-value="ratesByCurrency[cur] = $event"
        />
      </el-form>
      <div v-if="backdated && historyFailed" class="row-wrap" role="alert">
        {{ t('common.loadFailed') }}
        <el-button link type="primary" @click="loadHistory">{{ t('common.refreshLatest') }}</el-button>
      </div>
      <div class="batch-list">
        <div v-if="!rows.length" class="field-hint">{{ t('batch.empty') }}</div>
        <div v-for="row in rows" :key="row.holding.id" class="batch-row">
          <div class="identity stack-xs">
            <div class="row-wrap">
              <strong>{{ demoAwareLabel(row.holding.name) }}</strong>
              <el-tag v-if="row.isForeign" size="small" type="success" effect="plain" round class="mono">
                {{ row.currency }}
              </el-tag>
            </div>
            <span class="field-hint">
              {{ institutionLabel(row.holding.institutionName) }} · {{ demoAwareLabel(row.holding.ownerNickname) }}
              <template v-if="row.holding.symbol"> · {{ row.holding.symbol }}</template>
            </span>
            <span class="field-hint">
              {{ t('batch.current') }}
              <span class="mono">{{ hidden ? '••••' : formatMoney(row.holding.summary.currentMarketCents) }}</span>
            </span>
          </div>
          <div class="batch-inputs">
            <div class="mode stack-xs">
              <el-select
                v-if="row.holding.summary.quantity"
                v-model="row.draft.mode"
                :aria-label="t('batch.mode', { name: row.holding.name })"
                :disabled="saving"
                @change="serverError = ''"
              >
                <el-option :label="row.marketLabel" value="amount" />
                <el-option :label="row.priceLabel" value="unitPrice" :disabled="!row.quantity" />
              </el-select>
              <span v-else class="mode-text">
                {{ row.marketLabel }}
              </span>
              <span v-if="row.quantity && !hidden" class="field-hint mono">
                {{ t(row.holding.type === 'gold' ? 'gold.batchQuantity' : 'batch.quantity', { units: row.quantity }) }}
              </span>
            </div>
            <div class="stack-xs">
              <el-input
                v-model="row.draft[row.draft.mode]"
                :aria-label="row.holding.name + ' · ' + (row.draft.mode === 'amount' ? row.marketLabel : row.priceLabel)"
                :inputmode="row.draft.mode === 'amount' ? amountInputModeFor(row.currency) : 'decimal'"
                :placeholder="row.draft.mode === 'amount' ? amountPlaceholderFor(row.currency) : '0.0000'"
                :disabled="saving || (row.beforeBuy && !row.input)"
                clearable
                @input="serverError = ''"
              />
              <span v-if="fetching && backdated && row.draft.mode === 'unitPrice'" class="field-hint">
                {{ t('common.loading') }}
              </span>
            </div>
          </div>
          <div class="preview stack-xs">
            <span class="field-hint">{{ t('batch.preview') }}</span>
            <strong class="mono">
              {{ row.preview === null ? '—' : hidden ? '••••' : formatMoney(row.preview) }}
            </strong>
            <span v-if="row.isForeign && row.foreignPreview !== null && !hidden" class="field-hint mono">
              {{ formatCurrency(row.foreignPreview, row.currency) }}
            </span>
            <span v-if="row.change !== null && !hidden" class="field-hint">
              {{ t('batch.change') }} <span class="mono">{{ formatSignedProfit(row.change) }}</span>
            </span>
          </div>
          <span v-if="row.error" class="issue" :class="{ muted: !row.input }">{{ row.error }}</span>
        </div>
      </div>
    </div>
    <template #footer>
      <div class="stack-sm">
        <div v-if="serverError || !validDate || entered.length > 100" class="issue" role="alert">
          {{ serverError || (!validDate ? t('batch.invalidDate') : t('batch.limit')) }}
        </div>
        <div class="row-between batch-footer">
          <span class="field-hint">{{ t('batch.count', { count: entered.length, total: rows.length }) }}</span>
          <div>
            <el-button :disabled="saving" @click="open = false">{{ t('common.cancel') }}</el-button>
            <el-button type="primary" :disabled="!ready" :loading="saving" @click="save">
              {{ t('common.save') }}
            </el-button>
          </div>
        </div>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
.batch-date, .batch-footer {
  flex-wrap: wrap;
  gap: 0.5rem;
}

.batch-list {
  max-height: min(54dvh, 540px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 4px;
}

.batch-row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(260px, 1.85fr) minmax(0, 1fr);
  align-items: center;
  gap: 0.75rem;
  padding: 0.9rem 0;
  border-top: 1px solid var(--color-divider);
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.batch-inputs {
  display: grid;
  grid-template-columns: minmax(160px, 0.95fr) minmax(0, 1fr);
  align-items: start;
  gap: 0.75rem;
}

.mode-text {
  display: flex;
  align-items: center;
  min-height: var(--el-component-size, 32px);
}

.preview {
  text-align: right;
}

.issue {
  grid-column: 1 / -1;
  font-size: 12px;
  text-align: left;
  color: var(--color-rose-deep);
}

.issue.muted {
  color: var(--color-muted);
}

@media (max-width: 700px) {
  .batch-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .batch-inputs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .identity, .preview {
    grid-column: 1 / -1;
    text-align: left;
  }

  .preview {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
}
</style>
