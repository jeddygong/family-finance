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
  type HoldingType,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import { createHolding } from '../../api/holdings';
import FieldErrors from '../common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';

const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();

const loading = ref(false);
const submitting = ref(false);
const errorSummary = ref('');
const allFieldErrors = ref<FieldError[]>([]);
const fieldErrorMap = ref<Record<string, string>>({});

const typeOptions = [
  { label: '活期类', value: 'demand' },
  { label: '定期类', value: 'fixed' },
  { label: '基金', value: 'fund' },
];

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
    await Promise.all([dict.loadInstitutions(), dict.loadMembers()]);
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
    errorSummary.value = error instanceof ApiError ? error.message : '加载机构与成员失败';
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
    institutionIds: new Set(dict.institutions.map((item) => item.id)),
    memberIds: new Set(dict.activeMembers.map((item) => item.id)),
  });

  if (localErrors.length > 0) {
    allFieldErrors.value = localErrors;
    fieldErrorMap.value = mapFieldErrors(localErrors);
    errorSummary.value = localErrors[0]?.message ?? '请检查表单输入';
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
          <h3 class="section-title">新增理财持仓</h3>
          <p class="field-hint">录入新投资标的与成本本金，自动纳入家庭理财看板</p>
        </div>
      </div>
    </template>

    <el-skeleton v-if="loading" :rows="5" animated />

    <div v-else class="stack-md">
      <FieldErrors :summary="errorSummary" :errors="allFieldErrors" />

      <el-form label-position="top" @submit.prevent="handleSubmit">
        <el-form-item label="产品类型">
          <el-segmented
            v-model="form.type"
            :options="typeOptions"
            block
            @change="(val) => (form.type = val as HoldingType)"
          />
        </el-form-item>

        <div class="form-grid form-grid-2">
          <el-form-item required :error="fieldErrorMap.name">
            <template #label>
              <div class="row-between label-full">
                <span>产品名称</span>
                <span class="field-hint mono">
                  {{ countChars(form.name.trim()) }}/{{ MAX_HOLDING_NAME_LENGTH }}
                </span>
              </div>
            </template>
            <el-input v-model="form.name" placeholder="例如：招银理财·日日盈3号" clearable />
          </el-form-item>

          <el-form-item label="所属机构" required :error="fieldErrorMap.institution">
            <el-select v-model="form.institutionId" placeholder="请选择机构" style="width: 100%">
              <el-option
                v-for="inst in dict.institutions"
                :key="inst.id"
                :label="inst.name"
                :value="inst.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item label="首次买入本金（元）" required :error="fieldErrorMap['initial-amount']">
            <el-input
              v-model="form.initialAmount"
              inputmode="decimal"
              placeholder="10000.00"
              class="mono"
            >
              <template #prefix><span class="mono">¥</span></template>
            </el-input>
          </el-form-item>

          <el-form-item
            label="当前市值（选填，补录用）"
            :error="fieldErrorMap['initial-valuation']"
          >
            <el-input
              v-model="form.initialValuation"
              inputmode="decimal"
              placeholder="不填默认等于买入本金"
              class="mono"
            >
              <template #prefix><span class="mono">¥</span></template>
            </el-input>
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item label="首次买入日期" required :error="fieldErrorMap['first-bought-on']">
            <el-date-picker
              v-model="form.firstBoughtOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableFutureDate"
            />
          </el-form-item>

          <el-form-item label="持有人" required :error="fieldErrorMap.owner">
            <el-select v-model="form.ownerUserId" placeholder="请选择持有人" style="width: 100%">
              <el-option
                v-for="member in dict.activeMembers"
                :key="member.id"
                :label="member.nickname"
                :value="member.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item
          v-if="form.type === 'fixed'"
          label="投资到期日（定期必填）"
          required
          :error="fieldErrorMap['maturity-on']"
        >
          <el-date-picker
            v-model="form.maturityOn"
            type="date"
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            placeholder="选择到期日"
          />
        </el-form-item>

        <el-form-item :error="fieldErrorMap.note">
          <template #label>
            <div class="row-between label-full">
              <span>备注（选填）</span>
              <span class="field-hint mono">
                {{ countChars(form.note.trim()) }}/{{ MAX_NOTE_LENGTH }}
              </span>
            </div>
          </template>
          <el-input
            v-model="form.note"
            placeholder="例如：现金流储备、产品代码、预期年化等"
            clearable
          />
        </el-form-item>
      </el-form>
    </div>

    <template #footer>
      <div class="row-between dialog-foot">
        <span class="field-hint modal-sync-note">
          <CheckCircle2 :size="14" :stroke-width="1.75" class="sync-ok" />
          数据独立于日常收支账本
        </span>
        <div class="row-wrap">
          <el-button @click="modals.closeHoldingCreate()">取消</el-button>
          <el-button type="primary" :loading="submitting" @click="handleSubmit">
            确认添加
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
