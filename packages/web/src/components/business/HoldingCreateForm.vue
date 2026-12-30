<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { CheckCircle2 } from 'lucide-vue-next';
import {
  MAX_HOLDING_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MESSAGES,
  isUsdCnyRate,
  formatISODate,
  unitValueCents,
  validateHoldingDraft,
  type FieldError,
  type HoldingType,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import { createHolding } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { demoAwareLabel, institutionLabel, localizeMessage, unitLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';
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
const { t } = useI18n();
const { currencyCode, currencySymbol, amountPlaceholder, amountInputMode, formatMoney } = useMoney();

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
  symbol: '',
  exchange: '',
  institutionId: '',
  type: 'demand' as HoldingType,
  ownerUserId: '',
  initialAmount: '',
  initialQuantity: '',
  initialUnitPrice: '',
  firstBoughtOn: auth.today,
  maturityOn: '',
  initialValuation: '',
  note: '',
});
const usd = computed(() => form.type === 'usd_wealth');
const usdCnyRate = ref('');
const valuationRate = ref('');
const separateRate = computed(() => usd.value && form.firstBoughtOn < auth.today && !!form.initialValuation.trim());
const ratesValid = computed(() => !usd.value || (isUsdCnyRate(usdCnyRate.value) &&
  (!separateRate.value || !valuationRate.value || isUsdCnyRate(valuationRate.value))));
const canSave = computed(() => ratesValid.value && funding.value?.canSave && !instrument.value?.pending);
const fund = computed(() => instrument.value?.fund);
const priceEdited = ref(false);
const methodEdited = ref(false);
watch(fund, (next, previous) => {
  if (!form.name.trim() || form.name === previous?.name) form.name = next?.name ?? '';
  if (next && !methodEdited.value && !form.initialValuation.trim()) unitsMode.value = true;
});
// Keep a published NAV separate from a manually entered price. The latter
// always uses the household's current date, even when a preview is available.
const published = computed(() => {
  const quote = fund.value;
  return quote && !priceEdited.value && !form.initialUnitPrice && quote.date >= form.firstBoughtOn
    && quote.date <= auth.today ? quote : undefined;
});
const unitPrice = computed({
  get: () => published.value?.unitPrice ?? form.initialUnitPrice,
  set: (value: string) => { priceEdited.value = true; form.initialUnitPrice = value; },
});
// Never reinterpret an amount already typed in a different currency.
let alternateAmount = '';
let alternateValue = '';
watch(usd, () => {
  [form.initialAmount, alternateAmount] = [alternateAmount, form.initialAmount];
  [form.initialValuation, alternateValue] = [alternateValue, form.initialValuation];
  resetErrors();
});
const marketValue = computed(() =>
  unitValueCents(form.initialQuantity.trim(), unitPrice.value.trim(), currencyCode.value),
);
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
  const byUnit = !usd.value && unitsMode.value;
  const draft = {
    ...form,
    ...funding.value.payload,
    name: form.name.trim(),
    symbol: form.symbol.trim(),
    exchange: form.exchange.trim(),
    initialValuation: byUnit ? '' : form.initialValuation.trim(),
    initialQuantity: byUnit ? form.initialQuantity.trim() : '',
    initialUnitPrice: byUnit ? unitPrice.value.trim() : '',
    initialValuationOn: byUnit ? published.value?.date : undefined,
    usdCnyRate: usd.value ? usdCnyRate.value.trim() : undefined,
    valuationUsdCnyRate: separateRate.value ? valuationRate.value.trim() || undefined : undefined,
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
      id: mutationId,
      maturityOn: form.type === 'fixed' ? form.maturityOn : undefined,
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
        <el-form-item :label="t('holdingCreate.instLabel')" required :error="fieldError('institution')">
          <el-select v-model="form.institutionId" :placeholder="t('holdingCreate.instPlaceholder')">
            <el-option
              v-for="inst in dict.institutions"
              :key="inst.id"
              :label="institutionLabel(inst.name)"
              :value="inst.id"
            />
          </el-select>
        </el-form-item>
      </div>

      <el-form-item :label="t('holdingCreate.nameLabel')" required :error="fieldError('name')">
        <el-input
          v-model="form.name"
          :maxlength="MAX_HOLDING_NAME_LENGTH"
          :placeholder="t(instrument?.canPreview ? 'quotes.autoName' : usd ? 'usd.name' : form.type === 'gold' ? 'gold.namePlaceholder' : 'holdingCreate.namePlaceholder')"
          show-word-limit
          clearable
        />
      </el-form-item>

      <HoldingInstrumentFields
        ref="instrument"
        lookup-fund
        v-model:symbol="form.symbol"
        v-model:exchange="form.exchange"
        :type="form.type"
        :has-units="unitsMode && !!form.initialQuantity.trim()"
      />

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

      <el-form-item
        v-if="form.type === 'fixed'"
        :label="t('holdingCreate.maturityLabel')"
        required
        :error="fieldError('maturity-on')"
      >
        <el-date-picker
          v-model="form.maturityOn"
          type="date"
          value-format="YYYY-MM-DD"
          format="YYYY-MM-DD"
          :placeholder="t('holdingCreate.maturityPlaceholder')"
        />
      </el-form-item>

      <template v-if="usd">
        <UsdRateField v-model="usdCnyRate" :past="form.firstBoughtOn < auth.today" />
        <UsdAmountField
          v-model="form.initialAmount"
          :rate="usdCnyRate"
          :label="t('holdingCreate.initialAmountLabel', { currency: 'USD' })"
          :error="fieldError('initial-amount')"
          required
        />
        <UsdAmountField
          v-model="form.initialValuation"
          :rate="separateRate && valuationRate ? valuationRate : usdCnyRate"
          :label="t('usd.amount')"
          :placeholder="t('usd.amountHint')"
          :error="fieldError('initial-valuation')"
        />
        <UsdRateField v-if="separateRate" v-model="valuationRate" optional />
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
      <template v-if="!usd && unitsMode">
        <div class="form-grid form-grid-2">
          <el-form-item
            :label="unitLabel(form.type, fund ? 'quantity' : 'firstQuantity')"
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
            :label="unitLabel(form.type, 'unitPrice')"
            :error="fieldError('initial-unit-price')"
          >
            <el-input
              v-model="unitPrice"
              inputmode="decimal"
              :placeholder="t('position.precision')"
              class="mono"
            >
              <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
            </el-input>
          </el-form-item>
        </div>
        <div class="row-between price-preview" aria-live="polite">
          <span v-if="fund && fund.date < form.firstBoughtOn && !unitPrice" class="field-hint">{{ t('quotes.beforePurchase') }}</span>
          <span v-else class="field-hint">{{ t('position.initialNote', { date: published?.date ?? auth.today }) }}</span>
          <strong v-if="marketValue !== null" class="mono">
            {{ t('position.preview') }} {{ formatMoney(marketValue) }}
          </strong>
        </div>
      </template>
      <el-form-item
        v-else-if="!usd"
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

      <InvestmentFundingFields
        ref="funding"
        type="buy_initial"
        :usd-cny-rate="usd ? usdCnyRate : undefined"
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
        </span>
        <div class="row-wrap">
          <el-button @click="emit('cancel')">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" native-type="submit" :loading="submitting" :disabled="!canSave">
            {{ t('holdingCreate.confirmAdd') }}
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
}

.dialog-foot {
  border-top: 1px solid var(--color-divider);
  padding-top: 0.9rem;
  flex-wrap: wrap;
}
</style>
