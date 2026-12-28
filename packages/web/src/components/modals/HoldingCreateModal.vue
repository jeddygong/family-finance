<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { CheckCircle2, TrendingUp } from 'lucide-vue-next';
import {
  MAX_HOLDING_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MESSAGES,
  countChars,
  validateHoldingDraft,
  type FieldError,
  type HoldingDraft,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import { createHolding } from '../../api/holdings';
import HoldingTypeSelect from '../business/HoldingTypeSelect.vue';
import InstitutionCreateForm from '../business/InstitutionCreateForm.vue';
import { useMoney } from '../../i18n/money';
import { useI18n } from '../../i18n';
import {
  demoAwareLabel,
  institutionLabel,
  localizeMessage,
} from '../../i18n/domain';
import FieldErrors from '../common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();
const { t } = useI18n();
const { currencyCode, currencySymbol, amountPlaceholder, amountInputMode } = useMoney();

const loading = ref(false);
const submitting = ref(false);
const errorSummary = ref('');
const allFieldErrors = ref<FieldError[]>([]);
const fieldErrorMap = ref<Record<string, string>>({});

const form = reactive<HoldingDraft>({
  name: '',
  institutionId: '',
  type: 'demand',
  ownerUserId: '',
  initialAmount: '',
  firstBoughtOn: auth.today,
  maturityOn: '',
  initialValuation: '',
  note: '',
});

function disableFutureDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today;
}

async function hydrateModal() {
  errorSummary.value = '';
  allFieldErrors.value = [];
  fieldErrorMap.value = {};
  loading.value = true;
  try {
    await Promise.all([dict.loadInstitutions(!dict.institutions.length), dict.loadMembers()]);
    const preferredInst = auth.preferences?.lastInstitutionId;
    const hasPreferred = dict.institutions.some((inst) => inst.id === preferredInst);
    form.name = '';
    form.institutionId = hasPreferred ? preferredInst! : (dict.institutions[0]?.id ?? '');
    form.type = 'demand';
    form.ownerUserId = auth.user?.id ?? dict.activeMembers[0]?.id ?? '';
    form.initialAmount = '';
    form.firstBoughtOn = auth.today;
    form.maturityOn = '';
    form.initialValuation = '';
    form.note = '';
  } catch (error) {
    errorSummary.value =
      error instanceof ApiError ? error.message : t('holdingCreate.loadDepsFailed');
  } finally {
    loading.value = false;
  }
}

async function handleSubmit() {
  errorSummary.value = '';
  allFieldErrors.value = [];
  fieldErrorMap.value = {};

  const localErrors = validateHoldingDraft(form, {
    today: auth.today,
    currency: currencyCode.value,
    institutionIds: new Set(dict.institutions.map((item) => item.id)),
    memberIds: new Set(dict.activeMembers.map((item) => item.id)),
  });

  if (localErrors.length > 0) {
    allFieldErrors.value = localErrors;
    fieldErrorMap.value = mapFieldErrors(localErrors);
    errorSummary.value = localErrors[0]?.message ?? t('common.checkInput');
    return;
  }

  submitting.value = true;
  try {
    await createHolding({
      name: form.name.trim(),
      institutionId: form.institutionId,
      type: form.type,
      ownerUserId: form.ownerUserId,
      initialAmount: form.initialAmount,
      firstBoughtOn: form.firstBoughtOn,
      maturityOn: form.type === 'fixed' ? form.maturityOn : undefined,
      initialValuation: form.initialValuation.trim() || undefined,
      note: form.note.trim(),
    });
    auth.patchLastInstitution(form.institutionId);
    ui.showToast(MESSAGES.savedToast, 'success');
    modals.notifyHoldingsChanged();
    modals.closeHoldingCreate();
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
      allFieldErrors.value = error.fieldErrors;
      fieldErrorMap.value = mapFieldErrors(error.fieldErrors);
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}

watch(
  () => modals.holdingCreateOpen,
  (isOpen) => {
    if (isOpen) {
      void hydrateModal();
    }
  },
);
</script>

<template>
  <el-dialog
    v-model="modals.holdingCreateOpen"
    width="600px"
    align-center
    destroy-on-close
    class="responsive-dialog"
  >
    <template #header>
      <div class="dialog-head">
        <span class="metric-icon metric-icon-blue">
          <TrendingUp :size="18" :stroke-width="1.75" />
        </span>
        <div>
          <h3 class="section-title">{{ t('holdingCreate.modalTitle') }}</h3>
          <p class="field-hint">{{ t('holdingCreate.modalSub') }}</p>
        </div>
      </div>
    </template>

    <el-skeleton v-if="loading" :rows="5" animated />

    <InstitutionCreateForm
      v-else-if="!errorSummary && !dict.institutions.length"
      first-holding
      @created="form.institutionId = $event"
    />
    <div v-else class="stack-md">
      <FieldErrors :summary="errorSummary" :errors="allFieldErrors" />

      <el-form label-position="top" @submit.prevent="handleSubmit">
        <el-form-item :label="t('holdingCreate.typeLabel')">
          <HoldingTypeSelect v-model="form.type" />
        </el-form-item>

        <div class="form-grid form-grid-2">
          <el-form-item
            required
            :error="fieldErrorMap.name ? localizeMessage(fieldErrorMap.name) : undefined"
          >
            <template #label>
              <div class="row-between label-full">
                <span>{{ t('holdingCreate.nameLabel') }}</span>
                <span class="field-hint mono">
                  {{ countChars(form.name.trim()) }}/{{ MAX_HOLDING_NAME_LENGTH }}
                </span>
              </div>
            </template>
            <el-input
              v-model="form.name"
              :placeholder="t('holdingCreate.namePlaceholder')"
              clearable
            />
          </el-form-item>

          <el-form-item
            :label="t('holdingCreate.instLabel')"
            required
            :error="
              fieldErrorMap.institution ? localizeMessage(fieldErrorMap.institution) : undefined
            "
          >
            <el-select
              v-model="form.institutionId"
              :placeholder="t('holdingCreate.instPlaceholder')"
              style="width: 100%"
            >
              <el-option
                v-for="inst in dict.institutions"
                :key="inst.id"
                :label="institutionLabel(inst.name)"
                :value="inst.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item
            :label="t('holdingCreate.initialAmountLabel')"
            required
            :error="
              fieldErrorMap['initial-amount']
                ? localizeMessage(fieldErrorMap['initial-amount'])
                : undefined
            "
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

          <el-form-item
            :label="t('holdingCreate.initialValLabel')"
            :error="
              fieldErrorMap['initial-valuation']
                ? localizeMessage(fieldErrorMap['initial-valuation'])
                : undefined
            "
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
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item
            :label="t('holdingCreate.buyDateLabel')"
            required
            :error="
              fieldErrorMap['first-bought-on']
                ? localizeMessage(fieldErrorMap['first-bought-on'])
                : undefined
            "
          >
            <el-date-picker
              v-model="form.firstBoughtOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableFutureDate"
            />
          </el-form-item>

          <el-form-item
            :label="t('holdingCreate.ownerLabel')"
            required
            :error="fieldErrorMap.owner ? localizeMessage(fieldErrorMap.owner) : undefined"
          >
            <el-select
              v-model="form.ownerUserId"
              :placeholder="t('holdingCreate.ownerPlaceholder')"
              style="width: 100%"
            >
              <el-option
                v-for="member in dict.activeMembers"
                :key="member.id"
                :label="demoAwareLabel(member.nickname)"
                :value="member.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item
          v-if="form.type === 'fixed'"
          :label="t('holdingCreate.maturityLabel')"
          required
          :error="
            fieldErrorMap['maturity-on'] ? localizeMessage(fieldErrorMap['maturity-on']) : undefined
          "
        >
          <el-date-picker
            v-model="form.maturityOn"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            :placeholder="t('holdingCreate.maturityPlaceholder')"
          />
        </el-form-item>

        <el-form-item :error="fieldErrorMap.note ? localizeMessage(fieldErrorMap.note) : undefined">
          <template #label>
            <div class="row-between label-full">
              <span>{{ t('common.optionalNote') }}</span>
              <span class="field-hint mono">
                {{ countChars(form.note.trim()) }}/{{ MAX_NOTE_LENGTH }}
              </span>
            </div>
          </template>
          <el-input
            v-model="form.note"
            :placeholder="t('holdingCreate.notePlaceholder')"
            clearable
          />
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <div class="row-between dialog-foot">
        <span class="field-hint modal-sync-note">
          <CheckCircle2 :size="14" :stroke-width="1.75" class="sync-ok" />
          {{ t('holdingCreate.separateNote') }}
        </span>
        <div class="row-wrap">
          <el-button @click="modals.closeHoldingCreate()">{{ t('common.cancel') }}</el-button>
          <el-button
            v-if="!loading && dict.institutions.length"
            type="primary"
            :loading="submitting"
            @click="handleSubmit"
          >
            {{ t('holdingCreate.confirmAdd') }}
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.dialog-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}

.label-full {
  width: 100%;
}

.dialog-foot {
  flex-wrap: wrap;
}

.modal-sync-note {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.sync-ok {
  color: var(--color-emerald);
}
</style>
