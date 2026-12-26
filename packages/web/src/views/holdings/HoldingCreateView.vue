<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, CheckCircle2 } from 'lucide-vue-next';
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
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();

const loading = ref(true);
const submitting = ref(false);
const errorSummary = ref('');
const allErrors = ref<FieldError[]>([]);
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

const noteCount = computed(() => countChars(form.note.trim()));

function disableFutureDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today;
}

onMounted(async () => {
  try {
    await Promise.all([dict.loadInstitutions(true), dict.loadMembers(true)]);
    const preferredInst = auth.preferences?.lastInstitutionId;
    const validPreferred = dict.institutions.some((item) => item.id === preferredInst);
    form.institutionId = validPreferred ? preferredInst! : (dict.institutions[0]?.id ?? '');
    form.ownerUserId = auth.user?.id ?? dict.activeMembers[0]?.id ?? '';
    form.firstBoughtOn = auth.today;
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : '加载机构与成员失败';
  } finally {
    loading.value = false;
  }
});

async function handleSubmit() {
  errorSummary.value = '';
  allErrors.value = [];
  fieldErrorMap.value = {};

  const localErrors = validateHoldingDraft(form, {
    today: auth.today,
    institutionIds: new Set(dict.institutions.map((item) => item.id)),
    memberIds: new Set(dict.activeMembers.map((item) => item.id)),
  });

  if (localErrors.length > 0) {
    allErrors.value = localErrors;
    fieldErrorMap.value = mapFieldErrors(localErrors);
    errorSummary.value = localErrors[0]?.message ?? '请检查表单输入';
    return;
  }

  submitting.value = true;
  try {
    const res = await createHolding({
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
    await router.replace(`/holdings/${res.holding.id}`);
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
      allErrors.value = error.fieldErrors;
      fieldErrorMap.value = mapFieldErrors(error.fieldErrors);
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section class="create-shell stack-md">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="router.back()">
          <ArrowLeft :size="16" :stroke-width="1.75" class="btn-ico" />
          返回
        </el-button>
        <div>
          <p class="eyebrow">NEW HOLDING ENTRY</p>
          <h1 class="page-title">新增理财产品</h1>
        </div>
      </div>
    </header>

    <el-card shadow="never">
      <el-skeleton v-if="loading" :rows="6" animated />

      <div v-else class="stack-md">
        <FieldErrors :summary="errorSummary" :errors="allErrors" />

        <el-form label-position="top" @submit.prevent="handleSubmit">
          <el-form-item label="产品类型">
            <el-segmented
              v-model="form.type"
              :options="typeOptions"
              block
              @change="(val) => (form.type = val as HoldingType)"
            />
          </el-form-item>

          <el-form-item label="首次买入本金（CNY）" required :error="fieldErrorMap['initial-amount']">
            <el-input
              v-model="form.initialAmount"
              size="large"
              inputmode="decimal"
              placeholder="0.00"
              class="mono big-amount-el"
            >
              <template #prefix><span class="mono big-currency">¥</span></template>
            </el-input>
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
              <el-input v-model="form.name" placeholder="例如：招银理财·日日盈添益3号" clearable />
            </el-form-item>

            <el-form-item label="发行 / 持有机构" required :error="fieldErrorMap.institution">
              <el-select v-model="form.institutionId" style="width: 100%">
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
            <el-form-item label="家庭持有人" required :error="fieldErrorMap.owner">
              <el-select v-model="form.ownerUserId" style="width: 100%">
                <el-option
                  v-for="member in dict.activeMembers"
                  :key="member.id"
                  :label="member.nickname"
                  :value="member.id"
                />
              </el-select>
            </el-form-item>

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
          </div>

          <div class="form-grid form-grid-2">
            <el-form-item
              v-if="form.type === 'fixed'"
              label="到期日（定期必填）"
              required
              :error="fieldErrorMap['maturity-on']"
            >
              <el-date-picker
                v-model="form.maturityOn"
                type="date"
                value-format="YYYY-MM-DD"
                format="YYYY-MM-DD"
              />
            </el-form-item>

            <el-form-item
              label="当前市值（选填，补录已有产品）"
              :error="fieldErrorMap['initial-valuation']"
            >
              <el-input
                v-model="form.initialValuation"
                inputmode="decimal"
                placeholder="不填则默认等于买入本金"
                class="mono"
              >
                <template #prefix><span class="mono">¥</span></template>
              </el-input>
            </el-form-item>
          </div>

          <el-form-item :error="fieldErrorMap.note">
            <template #label>
              <div class="row-between label-full">
                <span>备注（选填）</span>
                <span class="field-hint mono">{{ noteCount }}/{{ MAX_NOTE_LENGTH }}</span>
              </div>
            </template>
            <el-input v-model="form.note" placeholder="例如：产品代码、预期年化等" clearable />
          </el-form-item>

          <el-button
            type="primary"
            size="large"
            native-type="submit"
            :loading="submitting"
            class="btn-block"
          >
            <CheckCircle2 :size="16" :stroke-width="2" class="btn-ico" />
            立即确认买入并建仓
          </el-button>
        </el-form>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.create-shell {
  max-width: 760px;
}

.btn-ico {
  margin-right: 4px;
}

.label-full {
  width: 100%;
}

.big-currency {
  font-size: 20px;
  font-weight: 700;
}

.big-amount-el :deep(.el-input__inner) {
  font-family: var(--font-mono);
  font-size: 26px;
  font-weight: 700;
  height: 50px;
}
</style>
