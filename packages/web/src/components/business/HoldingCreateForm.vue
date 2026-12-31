<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { CheckCircle2 } from 'lucide-vue-next';
import {
  CURRENCY_CODES,
  MAX_HOLDING_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MESSAGES,
  convertForeignCents,
  isUsdCnyRate,
  isWealthType,
  formatISODate,
  unitValueCents,
  validateHoldingDraft,
  type CurrencyCode,
  type FieldError,
  type HoldingType,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import { createHolding } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, institutionLabel, localizeMessage, unitLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { currencyLabel } from '../../i18n/preferences';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';
import { instrumentCodes } from '../../views/holdings/instrumentForm';
import FieldErrors from '../common/FieldErrors.vue';
import HoldingInstrumentFields from './HoldingInstrumentFields.vue';
import HoldingTypeSelect from './HoldingTypeSelect.vue';
import InstitutionCreateForm from './InstitutionCreateForm.vue';
import InvestmentFundingFields from './InvestmentFundingFields.vue';
import ValuationMethod from './ValuationMethod.vue';
import UsdAmountField from './UsdAmountField.vue';
import UsdRateField from './UsdRateField.vue';

defineProps<{ modal?: boolean }>();
const emit = defineEmits<{ saved: [id: string]; cancel: [] }>();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const { t, locale } = useI18n();
const {
  currencyCode,
  currencySymbol,
  currencySymbolFor,
  amountPlaceholder,
  amountInputMode,
  formatMoney,
  formatCurrency,
} = useMoney();

const loading = ref(true);
const submitting = ref(false);
defineExpose({ submitting });
const errorSummary = ref('');
const errors = ref<FieldError[]>([]);
const fields = computed(() => mapFieldErrors(errors.value));
const unitsMode = ref(false);
const instrument = ref<InstanceType<typeof HoldingInstrumentFields>>();
const funding = ref<InstanceType<typeof InvestmentFundingFields>>();
const mutationId = crypto.randomUUID();
const form = reactive({
  name: '',
  salesCode: '',
  symbol: '',
  exchange: '',
  chinaWealthRegCode: '',
  institutionId: '',
  type: 'demand' as HoldingType,
  currency: currencyCode.value as CurrencyCode,
  ownerUserId: '',
  initialAmount: '',
  initialQuantity: '',
  initialUnitPrice: '',
  firstBoughtOn: auth.today,
  maturityOn: '' as string | null,
  initialValuation: '',
  note: '',
});
const isForeign = computed(() => form.currency !== currencyCode.value);
const currencyLocked = computed(() => form.type === 'usd_wealth' || !!instrument.value?.bankProvider);
const currencyOptions = computed(() =>
  CURRENCY_CODES.map((code) => ({ value: code, label: currencyLabel(code, locale.value) })),
);
const principalInBase = ref(false);
const principalCurrencyOptions = computed(() => [
  { label: t('usd.principalBaseOption', { currency: currencyCode.value }), value: true },
  { label: t('usd.principalForeignOption', { currency: form.currency }), value: false },
]);
const initialAmountCurrency = computed<CurrencyCode>(() =>
  !isForeign.value || principalInBase.value ? currencyCode.value : form.currency,
);
const principalUsesFx = computed(() => isForeign.value && !principalInBase.value);
const usdCnyRate = ref('');
const valuationRate = ref('');
let lastCustomCurrency: CurrencyCode = currencyCode.value;
watch(() => form.type, (next, prev) => {
  if (next === 'usd_wealth') {
    if (prev !== 'usd_wealth') lastCustomCurrency = form.currency;
    form.currency = 'USD';
  } else if (prev === 'usd_wealth') {
    form.currency = lastCustomCurrency;
  }
});
watch(() => form.currency, (next) => {
  if (form.type !== 'usd_wealth') lastCustomCurrency = next;
});
function applyBankCurrency(currency: 'CNY' | 'USD') {
  if (form.type === 'usd_wealth' && currency === 'CNY') {
    lastCustomCurrency = currency;
    form.type = 'bank_wealth';
  }
  form.currency = currency;
}
const nav = computed(() => instrument.value?.quote);
const productName = computed(() => instrument.value?.wealthName ?? nav.value?.name);
const namePlaceholder = computed(() => {
  if (instrument.value?.directBank) return t('bankForm.automaticName');
  if (instrument.value?.wealthEnabled) return t('wealth.autoName');
  if (instrument.value?.canPreview) return t('quotes.autoName');
  if (form.type === 'usd_wealth') return t('usd.name');
  return t(form.type === 'gold' ? 'gold.namePlaceholder' : 'holdingCreate.namePlaceholder');
});
const priceEdited = ref(false);
const methodEdited = ref(false);
watch(productName, (next, previous) => {
  if (!form.name.trim() || form.name === previous) form.name = next ?? '';
});
watch(nav, (next) => {
  if (next && !methodEdited.value && !form.initialValuation.trim()) unitsMode.value = true;
});
// Keep a published NAV separate from a manually entered price. The latter
// always uses the household's current date, even when a preview is available.
const published = computed(() => {
  const quote = nav.value;
  return quote && !priceEdited.value && !form.initialUnitPrice && quote.date >= form.firstBoughtOn
    && quote.date <= auth.today ? quote : undefined;
});
const unitPrice = computed({
  get: () => published.value?.unitPrice ?? form.initialUnitPrice,
  set: (value: string) => { priceEdited.value = true; form.initialUnitPrice = value; },
});
const hasInitialValuation = computed(() =>
  unitsMode.value ? !!unitPrice.value.trim() : !!form.initialValuation.trim(),
);
const usdNav = computed(() => unitsMode.value && form.currency === 'USD' ? published.value : undefined);
const separateRate = computed(() =>
  principalUsesFx.value && (form.firstBoughtOn < auth.today || !!usdNav.value) && hasInitialValuation.value,
);
const effectiveValuationRate = computed(() => {
  if (!isForeign.value) return '';
  if (principalInBase.value) return valuationRate.value;
  return separateRate.value && (valuationRate.value || usdNav.value) ? valuationRate.value : usdCnyRate.value;
});
const ratesValid = computed(() => {
  if (!isForeign.value) return true;
  if (principalInBase.value) return !hasInitialValuation.value || isUsdCnyRate(valuationRate.value);
  return isUsdCnyRate(usdCnyRate.value) &&
    (!separateRate.value || (!usdNav.value && !valuationRate.value) || isUsdCnyRate(valuationRate.value));
});
const canSave = computed(() => ratesValid.value && funding.value?.canSave && !instrument.value?.pending);
// Never reinterpret an amount already typed in a different currency.
const amountDrafts = new Map<CurrencyCode, string>();
watch(initialAmountCurrency, (next, prev) => {
  if (next === prev) return;
  amountDrafts.set(prev, form.initialAmount);
  form.initialAmount = amountDrafts.get(next) ?? '';
  resetErrors();
});
const valuationDrafts = new Map<CurrencyCode, string>();
const priceDrafts = new Map<CurrencyCode, string>();
watch(() => form.currency, (next, prev) => {
  if (next === prev) return;
  valuationDrafts.set(prev, form.initialValuation);
  priceDrafts.set(prev, form.initialUnitPrice);
  form.initialValuation = valuationDrafts.get(next) ?? '';
  form.initialUnitPrice = priceDrafts.get(next) ?? '';
  if (next === currencyCode.value) {
    usdCnyRate.value = '';
    valuationRate.value = '';
  }
  resetErrors();
});
const foreignMarketValue = computed(() =>
  unitValueCents(form.initialQuantity.trim(), unitPrice.value.trim(), form.currency),
);
const convertedMarketValue = computed(() => {
  if (foreignMarketValue.value === null) return null;
  if (!isForeign.value) return foreignMarketValue.value;
  return convertForeignCents(foreignMarketValue.value, effectiveValuationRate.value, currencyCode.value);
});
const ownerName = computed(() => dict.activeMembers.find(member => member.id === form.ownerUserId)?.nickname ?? '');

function fieldError(key: string) {
  const error = fields.value[key];
  return error ? localizeMessage(error, form.type) : undefined;
}

function resetErrors() {
  errorSummary.value = '';
  errors.value = [];
}

watch(unitsMode, resetErrors);

// A draft weight in grams must never become a share count when switching products.
let alternateUnits = { enabled: true, quantity: '', price: '' };
watch(() => form.type === 'gold', () => {
  const current = { enabled: unitsMode.value, quantity: form.initialQuantity, price: form.initialUnitPrice };
  unitsMode.value = alternateUnits.enabled && (current.enabled || !form.initialValuation.trim());
  form.initialQuantity = alternateUnits.quantity;
  form.initialUnitPrice = alternateUnits.price;
  alternateUnits = current;
  resetErrors();
});

onMounted(async () => {
  try {
    await Promise.all([dict.loadInstitutions(true), dict.loadMembers(true)]);
    const preferred = auth.preferences?.lastInstitutionId;
    form.institutionId = dict.institutions.find((inst) => inst.id === preferred)?.id
      ?? dict.institutions[0]?.id ?? '';
    form.ownerUserId = auth.user?.id ?? dict.activeMembers[0]?.id ?? '';
  } catch (error) {
    errorSummary.value =
      error instanceof ApiError ? error.message : t('holdingCreate.loadDepsFailed');
  } finally {
    loading.value = false;
  }
});

async function handleSubmit() {
  if (submitting.value || loading.value || !canSave.value || !funding.value) return;
  resetErrors();
  const byUnit = unitsMode.value;
  const draft = {
    ...form,
    ...funding.value.payload,
    name: form.name.trim(),
    ...instrumentCodes(form, instrument.value?.bankProvider, instrument.value?.bankPreviewId),
    currency: form.currency,
    initialAmountCurrency: isForeign.value ? initialAmountCurrency.value : undefined,
    maturityOn: (form.maturityOn ?? '').trim(),
    initialValuation: byUnit ? '' : form.initialValuation.trim(),
    initialQuantity: byUnit ? form.initialQuantity.trim() : '',
    initialUnitPrice: byUnit ? unitPrice.value.trim() : '',
    initialValuationOn: byUnit ? published.value?.date : undefined,
    usdCnyRate: principalUsesFx.value ? usdCnyRate.value.trim() : undefined,
    valuationUsdCnyRate: isForeign.value && hasInitialValuation.value
      ? (principalInBase.value ? valuationRate.value.trim() : (separateRate.value ? valuationRate.value.trim() || undefined : undefined))
      : undefined,
    note: form.note.trim(),
  };
  errors.value = validateHoldingDraft(draft, {
    today: auth.today,
    currency: currencyCode.value,
    institutionIds: new Set(dict.institutions.map((item) => item.id)),
    memberIds: new Set(dict.activeMembers.map((item) => item.id)),
  });
  if (byUnit && !draft.initialQuantity && !fields.value['initial-quantity']) {
    errors.value.push({ field: 'initial-quantity', message: form.type === 'gold' ? MESSAGES.quantityRequired : t('position.quantityRequired') });
  }
  if (errors.value.length) return;

  submitting.value = true;
  try {
    const result = await createHolding({
      ...draft,
      rememberBankMapping: isWealthType(form.type) ? instrument.value?.rememberBankMapping ?? false : undefined,
      id: mutationId,
      maturityOn: draft.maturityOn || undefined,
      initialValuation: draft.initialValuation || undefined,
      initialQuantity: draft.initialQuantity || undefined,
      initialUnitPrice: draft.initialUnitPrice || undefined,
    });
    auth.patchLastInstitution(draft.institutionId);
    ui.showToast(MESSAGES.savedToast, 'success');
    emit('saved', result.holding.id);
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
      errors.value = error.fieldErrors;
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-skeleton v-if="loading" :rows="6" animated />
  <InstitutionCreateForm
    v-else-if="!errorSummary && !dict.institutions.length"
    first-holding
    @created="form.institutionId = $event"
  />
  <div v-else class="stack-md">
    <FieldErrors :summary="errorSummary" :errors="errors" :holding-type="form.type" />
    <el-form class="create-form" label-position="top" :disabled="submitting" @submit.prevent="handleSubmit">
      <div class="form-grid form-grid-2">
        <el-form-item :label="t('holdingCreate.typeLabel')">
          <HoldingTypeSelect v-model="form.type" />
        </el-form-item>
        <el-form-item :label="t('usd.currencyLabel')" :error="fieldError('currency')">
          <el-select
            v-model="form.currency"
            filterable
            :disabled="currencyLocked"
            :aria-label="t('usd.currencyLabel')"
          >
            <el-option
              v-for="item in currencyOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <span v-if="form.type === 'usd_wealth' || isForeign" class="field-hint">
            {{ form.type === 'usd_wealth' ? t('usd.currencyLockedHint') : t('usd.currencyHint') }}
          </span>
        </el-form-item>
      </div>

      <div class="form-grid form-grid-2">
        <el-form-item
          :label="t('holdingCreate.instLabel')"
          required :error="fieldError('institution')"
        >
          <el-select v-model="form.institutionId" :placeholder="t('holdingCreate.instPlaceholder')">
            <el-option
              v-for="inst in dict.institutions"
              :key="inst.id"
              :label="institutionLabel(inst.name)"
              :value="inst.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="t('holdingCreate.ownerLabel')" required :error="fieldError('owner')">
          <el-select v-model="form.ownerUserId" :placeholder="t('holdingCreate.ownerPlaceholder')">
            <el-option
              v-for="member in dict.activeMembers"
              :key="member.id"
              :label="demoAwareLabel(member.nickname)"
              :value="member.id"
              :disabled="!auth.isAdmin && member.id !== auth.user?.id"
            />
          </el-select>
        </el-form-item>
      </div>

      <HoldingInstrumentFields
        ref="instrument"
        lookup-fund
        v-model:sales-code="form.salesCode"
        v-model:symbol="form.symbol"
        v-model:exchange="form.exchange"
        v-model:registration="form.chinaWealthRegCode"
        :institution-id="form.institutionId"
        :type="form.type"
        :currency="form.currency"
        @currency="applyBankCurrency"
        :has-units="unitsMode && !!form.initialQuantity.trim()"
      />

      <el-form-item :label="t('holdingCreate.nameLabel')" required :error="fieldError('name')">
        <el-input
          v-model="form.name"
          :maxlength="MAX_HOLDING_NAME_LENGTH"
          :placeholder="namePlaceholder"
          show-word-limit
          clearable
        />
      </el-form-item>

      <div class="form-grid form-grid-2">
        <el-form-item
          :label="t('holdingCreate.buyDateLabel')"
          required
          :error="fieldError('first-bought-on')"
        >
          <el-date-picker
            v-model="form.firstBoughtOn"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            :clearable="false"
            :disabled-date="(date: Date) => formatISODate(date) > auth.today"
          />
        </el-form-item>

        <el-form-item
          :label="t(form.type === 'fixed' ? 'holdingCreate.maturityLabel' : 'holdingDetail.optionalMaturityDate')"
          :required="form.type === 'fixed'"
          :error="fieldError('maturity-on')"
        >
          <el-date-picker
            v-model="form.maturityOn"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            :clearable="form.type !== 'fixed'"
            :placeholder="t('holdingCreate.maturityPlaceholder')"
          />
        </el-form-item>
      </div>

      <template v-if="isForeign">
        <el-form-item :label="t('usd.principalCurrency')">
          <el-segmented
            v-model="principalInBase"
            :options="principalCurrencyOptions"
            :aria-label="t('usd.principalCurrency')"
            style="width: 100%"
            block
          />
          <span class="field-hint">
            {{ t(principalInBase ? 'usd.principalBaseHint' : 'usd.principalForeignHint', { base: currencyCode }) }}
          </span>
        </el-form-item>
        <UsdRateField
          v-if="principalUsesFx"
          v-model="usdCnyRate"
          :from-currency="form.currency"
          :past="form.firstBoughtOn < auth.today"
        />
        <UsdAmountField
          v-if="principalUsesFx"
          v-model="form.initialAmount"
          :currency="form.currency"
          :rate="usdCnyRate"
          :label="t('holdingCreate.initialAmountLabel', { currency: form.currency })"
          :error="fieldError('initial-amount')"
          required
        />
        <el-form-item
          v-else
          :label="t('holdingCreate.initialAmountLabel', { currency: currencyCode })"
          required
          :error="fieldError('initial-amount')"
        >
          <el-input
            v-model="form.initialAmount"
            :inputmode="amountInputMode"
            :placeholder="amountPlaceholder"
            class="mono"
          >
            <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
          </el-input>
        </el-form-item>
        <ValuationMethod v-model="unitsMode" :type="form.type" @update:model-value="methodEdited = true" />
      </template>
      <div v-else class="form-grid form-grid-2">
        <el-form-item
          :label="t('holdingCreate.initialAmountLabel')"
          required
          :error="fieldError('initial-amount')"
        >
          <el-input
            v-model="form.initialAmount"
            :inputmode="amountInputMode"
            :placeholder="amountPlaceholder"
            class="mono"
          >
            <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
          </el-input>
        </el-form-item>
        <ValuationMethod v-model="unitsMode" :type="form.type" @update:model-value="methodEdited = true" />
      </div>

      <el-button
        v-if="instrument?.suggestUnits && !unitsMode && !form.initialValuation.trim()"
        class="units-prompt"
        link
        type="primary"
        @click="unitsMode = true"
      >
        {{ t(form.type === 'gold' ? 'gold.unitPrompt' : 'quotes.unitPrompt') }}
      </el-button>
      <template v-if="unitsMode">
        <div class="form-grid form-grid-2">
          <el-form-item
            :label="unitLabel(form.type, nav ? 'quantity' : 'firstQuantity')"
            required
            :error="fieldError('initial-quantity')"
          >
            <el-input
              v-model="form.initialQuantity"
              inputmode="decimal"
              :placeholder="t('position.precision')"
              class="mono"
            />
          </el-form-item>
          <el-form-item
            :label="unitLabel(form.type, 'unitPrice', form.currency)"
            :error="fieldError('initial-unit-price')"
          >
            <el-input
              v-model="unitPrice"
              inputmode="decimal"
              :placeholder="t('position.precision')"
              class="mono"
            >
              <template #prefix><span class="mono">{{ currencySymbolFor(form.currency) }}</span></template>
            </el-input>
          </el-form-item>
        </div>
        <div class="row-between price-preview" aria-live="polite">
          <span v-if="nav && nav.date < form.firstBoughtOn && !unitPrice" class="field-hint">{{ t('quotes.beforePurchase') }}</span>
          <span v-else class="field-hint">{{ t('position.initialNote', { date: published?.date ?? auth.today }) }}</span>
          <div v-if="isForeign && foreignMarketValue !== null" class="row-wrap foreign-unit-preview">
            <span class="field-hint">
              {{ t('usd.foreignUnitPreview', { currency: form.currency }) }}
              <strong class="mono">{{ formatCurrency(foreignMarketValue, form.currency) }}</strong>
            </span>
            <span class="field-hint">
              · {{ t('usd.baseConvertedPreview', { to: currencyCode }) }}
              <strong class="mono">{{ convertedMarketValue == null ? '—' : formatMoney(convertedMarketValue) }}</strong>
            </span>
          </div>
          <strong v-else-if="foreignMarketValue !== null" class="mono">
            {{ t('position.preview') }} {{ formatMoney(foreignMarketValue) }}
          </strong>
        </div>
      </template>
      <UsdAmountField
        v-else-if="isForeign"
        v-model="form.initialValuation"
        :currency="form.currency"
        :rate="effectiveValuationRate"
        :label="t('usd.amount', { currency: form.currency })"
        :placeholder="t(principalInBase ? 'usd.amountHintOptional' : 'usd.amountHint')"
        :error="fieldError('initial-valuation')"
      />
      <el-form-item
        v-else
        :label="t('holdingCreate.initialValLabel')"
        :error="fieldError('initial-valuation')"
      >
        <el-input
          v-model="form.initialValuation"
          :inputmode="amountInputMode"
          :placeholder="t('holdingCreate.initialValPlaceholder')"
          class="mono"
        >
          <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
        </el-input>
      </el-form-item>

      <UsdRateField
        v-if="isForeign && principalInBase"
        v-model="valuationRate"
        :nav="usdNav"
        :from-currency="form.currency"
        :label="t('usd.settlementRate', { from: form.currency, to: currencyCode })"
        :optional="!hasInitialValuation"
        auto-fetch
      />
      <UsdRateField
        v-else-if="separateRate"
        v-model="valuationRate"
        :nav="usdNav"
        :from-currency="form.currency"
        :optional="!usdNav"
      />

      <InvestmentFundingFields
        ref="funding"
        type="buy_initial"
        :usd-cny-rate="principalUsesFx ? usdCnyRate : undefined"
        :input-currency="initialAmountCurrency"
        :amount="form.initialAmount"
        :date="form.firstBoughtOn"
        :owner-user-id="form.ownerUserId"
        :owner-name="ownerName"
      />

      <el-form-item :label="t('common.optionalNote')" :error="fieldError('note')">
        <el-input
          v-model="form.note"
          :maxlength="MAX_NOTE_LENGTH"
          :placeholder="t('holdingCreate.notePlaceholder')"
          show-word-limit
          clearable
        />
      </el-form-item>

      <footer v-if="modal" class="row-between dialog-foot">
        <span class="field-hint row-wrap">
          <CheckCircle2 :size="14" :stroke-width="1.75" color="var(--color-emerald)" />
          {{ t('holdingCreate.separateNote') }}
          <template v-if="isForeign">
            <el-tag size="small" type="success" effect="light" round class="mono">{{ form.currency }}</el-tag>
            <span>{{ t('usd.foreignTagHint', { currency: form.currency, base: currencyCode }) }}</span>
          </template>
        </span>
        <div class="row-wrap">
          <el-button @click="emit('cancel')">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" native-type="submit" :loading="submitting" :disabled="!canSave">
            {{ t('holdingCreate.confirmAdd') }}
            <span v-if="isForeign" class="btn-currency-pill mono">{{ form.currency }}</span>
          </el-button>
        </div>
      </footer>
      <el-button
        v-else
        type="primary"
        size="large"
        native-type="submit"
        :loading="submitting"
        :disabled="!canSave"
        class="btn-block"
      >
        <CheckCircle2 :size="16" :stroke-width="2" style="margin-right: 4px" />
        {{ t('holdingCreate.confirmCreatePage') }}
        <span v-if="isForeign" class="btn-currency-pill mono">{{ form.currency }}</span>
      </el-button>
    </el-form>
  </div>
</template>

<style scoped>
.create-form :deep(.form-grid) {
  row-gap: 0;
}

.create-form :deep(.el-form-item__error) {
  position: static;
}

.units-prompt {
  white-space: normal;
  margin: -0.4rem 0 0.8rem;
  padding: 0;
  font-size: 13px;
}

.price-preview {
  margin: -0.45rem 0 1rem;
  color: var(--color-accent);
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
}

.foreign-unit-preview strong {
  color: var(--color-accent);
  margin-left: 0.25rem;
}

.btn-currency-pill {
  display: inline-flex;
  align-items: center;
  margin-left: 0.4rem;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  font-size: 11px;
  line-height: 1.5;
}

.dialog-foot {
  border-top: 1px solid var(--color-divider);
  padding-top: 0.9rem;
  flex-wrap: wrap;
  gap: 0.65rem 1rem;
}

.dialog-foot > div.row-wrap {
  margin-left: auto;
}
</style>
