<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-vue-next';
import {
  MESSAGES,
  centsToDecimalString,
  getBackdatedBeforeValuationHint,
  validateEditHoldingEvent,
  validateNewHoldingEvent,
  type HoldingComputedSummary,
  type HoldingEventType,
  type HoldingType,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import {
  createHoldingEvent,
  deleteHolding,
  deleteHoldingEvent,
  fetchHoldingDetail,
  restoreHolding,
  restoreHoldingEvent,
  updateHolding,
  updateHoldingEvent,
  type EnrichedHolding,
  type EnrichedHoldingEvent,
} from '../../api/holdings';
import AmountText from '../../components/common/AmountText.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';
import { useUndoStore } from '../../stores/undo';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const undo = useUndoStore();

const holdingId = String(route.params.id ?? '');
const loading = ref(true);
const loadError = ref('');
const holding = ref<EnrichedHolding | null>(null);
const summary = ref<HoldingComputedSummary | null>(null);
const events = ref<EnrichedHoldingEvent[]>([]);

const typeLabels: Record<HoldingType, string> = {
  demand: '活期类',
  fixed: '定期类',
  fund: '基金',
};

const eventTypeLabels: Record<HoldingEventType, string> = {
  buy_initial: '首次买入',
  buy_more: '追加买入',
  redeem_part: '部分赎回',
  redeem_all: '全部赎回',
  valuation: '更新市值',
};

const eventModalOpen = ref(false);
const editingEvent = ref<EnrichedHoldingEvent | null>(null);
const eventSubmitting = ref(false);
const eventError = ref('');
const eventConflict = ref(false);
const eventMutationId = ref(crypto.randomUUID());

const eventForm = reactive({
  type: 'buy_more' as Exclude<HoldingEventType, 'buy_initial'>,
  occurredOn: auth.today,
  amount: '',
});

const backdatedHint = computed(() => {
  if (!eventModalOpen.value || !eventForm.occurredOn) return '';
  return getBackdatedBeforeValuationHint(
    eventForm.occurredOn,
    events.value.map((item) => ({ ...item, deletedAt: null })),
    editingEvent.value?.id,
  );
});

const infoModalOpen = ref(false);
const infoSubmitting = ref(false);
const infoError = ref('');
const infoConflict = ref(false);
const infoForm = reactive({
  name: '',
  institutionId: '',
  type: 'demand' as HoldingType,
  ownerUserId: '',
  maturityOn: '',
  note: '',
});

function disableFutureDate(time: Date): boolean {
  const iso = `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;
  return iso > auth.today;
}

async function loadDetail() {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await fetchHoldingDetail(holdingId);
    auth.setToday(res.today);
    holding.value = res.holding;
    summary.value = res.summary;
    events.value = res.events;
  } catch (error) {
    loadError.value = error instanceof ApiError ? error.message : '加载理财详情失败';
  } finally {
    loading.value = false;
  }
}

function openCreateEventModal(type: Exclude<HoldingEventType, 'buy_initial'>) {
  editingEvent.value = null;
  eventForm.type = type;
  eventForm.occurredOn = auth.today;
  eventForm.amount = '';
  eventError.value = '';
  eventConflict.value = false;
  eventMutationId.value = crypto.randomUUID();
  eventModalOpen.value = true;
}

function openEditEventModal(item: EnrichedHoldingEvent) {
  editingEvent.value = item;
  eventForm.type = item.type === 'buy_initial' ? 'buy_more' : item.type;
  eventForm.occurredOn = item.occurredOn;
  eventForm.amount = centsToDecimalString(item.amountCents);
  eventError.value = '';
  eventConflict.value = false;
  eventModalOpen.value = true;
}

async function handleSaveEvent() {
  if (!holding.value) return;
  eventError.value = '';
  eventConflict.value = false;

  const existingRecords = events.value.map((item) => ({ ...item, deletedAt: null }));
  const localErrors = editingEvent.value
    ? validateEditHoldingEvent({
        holding: holding.value,
        existingEvents: existingRecords,
        targetEventId: editingEvent.value.id,
        occurredOn: eventForm.occurredOn,
        amount: eventForm.amount,
        today: auth.today,
      })
    : validateNewHoldingEvent({
        holding: holding.value,
        existingEvents: existingRecords,
        draft: {
          type: eventForm.type,
          occurredOn: eventForm.occurredOn,
          amount: eventForm.amount,
        },
        today: auth.today,
      });

  if (localErrors.length > 0) {
    eventError.value = localErrors[0]?.message ?? '请检查输入';
    return;
  }

  eventSubmitting.value = true;
  try {
    if (editingEvent.value) {
      await updateHoldingEvent(holding.value.id, editingEvent.value.id, {
        version: editingEvent.value.version,
        occurredOn: eventForm.occurredOn,
        amount: eventForm.amount,
      });
    } else {
      await createHoldingEvent(holding.value.id, {
        id: eventMutationId.value,
        type: eventForm.type,
        occurredOn: eventForm.occurredOn,
        amount: eventForm.amount,
      });
      eventMutationId.value = crypto.randomUUID();
    }
    eventModalOpen.value = false;
    ui.showToast(MESSAGES.savedToast, 'success');
    await loadDetail();
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 409) {
        eventConflict.value = true;
      }
      eventError.value = error.status === 401 ? MESSAGES.sessionExpiredOnSave : error.message;
    } else {
      eventError.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    eventSubmitting.value = false;
  }
}

async function handleDeleteEvent(item: EnrichedHoldingEvent) {
  if (!holding.value || item.type === 'buy_initial') return;
  const confirmed = await ui.confirm({
    title: '删除这条变动记录？',
    message: `删除 ${item.occurredOn} 的「${eventTypeLabels[item.type]}」记录，可在 5 秒内撤销。`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    const targetHoldingId = holding.value.id;
    await deleteHoldingEvent(targetHoldingId, item.id);
    await loadDetail();
    undo.show({
      message: `已删除「${eventTypeLabels[item.type]}」`,
      onRestore: async () => {
        await restoreHoldingEvent(targetHoldingId, item.id);
        await loadDetail();
      },
    });
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : '删除失败', 'error');
  }
}

async function openEditInfoModal() {
  if (!holding.value) return;
  await Promise.all([dict.loadInstitutions(), dict.loadMembers()]);
  infoForm.name = holding.value.name;
  infoForm.institutionId = holding.value.institutionId;
  infoForm.type = holding.value.type;
  infoForm.ownerUserId = holding.value.ownerUserId;
  infoForm.maturityOn = holding.value.maturityOn ?? '';
  infoForm.note = holding.value.note;
  infoError.value = '';
  infoConflict.value = false;
  infoModalOpen.value = true;
}

async function handleSaveInfo() {
  if (!holding.value) return;
  infoError.value = '';
  infoConflict.value = false;
  infoSubmitting.value = true;
  try {
    await updateHolding(holding.value.id, {
      version: holding.value.version,
      name: infoForm.name.trim(),
      institutionId: infoForm.institutionId,
      type: infoForm.type,
      ownerUserId: infoForm.ownerUserId,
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
  const confirmed = await ui.confirm({
    title: '删除理财产品',
    message: `删除理财『${target.name}』？它的全部变动记录会一起删除`,
    confirmLabel: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteHolding(target.id);
    undo.show({
      message: `已删除理财『${target.name}』`,
      onRestore: async () => {
        await restoreHolding(target.id);
        await router.replace(`/holdings/${target.id}`);
      },
    });
    await router.replace('/holdings');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : '删除失败', 'error');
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
        <RouterLink to="/holdings">
          <el-button text>
            <ArrowLeft :size="16" :stroke-width="1.75" class="btn-ico" />
            理财持仓
          </el-button>
        </RouterLink>
        <div v-if="holding">
          <p class="eyebrow">{{ holding.institutionName }} · {{ typeLabels[holding.type] }}</p>
          <div class="row-wrap">
            <h1 class="page-title">{{ holding.name }}</h1>
            <el-tag
              size="small"
              effect="light"
              round
              :type="summary?.status === 'settled' ? 'info' : 'primary'"
            >
              {{ summary?.status === 'settled' ? '已结清' : '持有中' }}
            </el-tag>
          </div>
        </div>
      </div>

      <div v-if="holding && holding.canEdit" class="row-wrap">
        <el-button size="small" plain @click="openEditInfoModal">
          <Pencil :size="14" :stroke-width="1.75" class="btn-ico" />
          编辑信息
        </el-button>
        <el-button size="small" type="danger" plain @click="handleDeleteHolding">
          <Trash2 :size="14" :stroke-width="1.75" class="btn-ico" />
          删除产品
        </el-button>
      </div>
    </header>

    <el-alert v-if="loadError" type="error" :title="loadError" show-icon :closable="false" />

    <el-card v-else-if="loading && !holding" shadow="never">
      <el-skeleton :rows="6" animated />
    </el-card>

    <template v-else-if="holding && summary">
      <div class="metrics-grid-4">
        <div class="metric-card">
          <span class="metric-label">当前市值</span>
          <AmountText :cents="summary.currentMarketCents" mode="plain" class="metric-value" />
        </div>
        <div class="metric-card">
          <span class="metric-label">累计买入</span>
          <AmountText :cents="summary.totalBoughtCents" mode="plain" class="metric-value" />
        </div>
        <div class="metric-card">
          <span class="metric-label">累计赎回</span>
          <AmountText :cents="summary.totalRedeemedCents" mode="plain" class="metric-value" />
        </div>
        <div class="metric-card">
          <span class="metric-label">累计收益</span>
          <AmountText :cents="summary.cumulativeGainCents" mode="holding-gain" class="metric-value" />
        </div>
      </div>

      <!-- Quick Action Bar -->
      <el-card v-if="holding.canEdit && summary.status === 'active'" shadow="never">
        <div class="row-wrap">
          <el-button type="primary" @click="openCreateEventModal('buy_more')">
            <Plus :size="15" :stroke-width="2" class="btn-ico" />
            追加买入
          </el-button>
          <el-button plain type="primary" @click="openCreateEventModal('valuation')">
            更新市值
          </el-button>
          <el-button plain @click="openCreateEventModal('redeem_part')">部分赎回</el-button>
          <el-button plain type="warning" @click="openCreateEventModal('redeem_all')">
            全部赎回
          </el-button>
        </div>
      </el-card>

      <!-- Basic Info via ElDescriptions -->
      <el-card shadow="never">
        <el-descriptions :column="2" border>
          <el-descriptions-item label="持有人">
            {{ holding.ownerNickname }}{{ holding.ownerStatus === 'removed' ? '（已移出）' : '' }}
          </el-descriptions-item>
          <el-descriptions-item label="首次买入日期">
            <span class="mono">{{ holding.firstBoughtOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="最近市值更新">
            <span class="mono">{{ summary.lastValueUpdatedOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="holding.maturityOn" label="到期日">
            <span class="mono">{{ holding.maturityOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="holding.note" label="备注" :span="2">
            {{ holding.note }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- Event History Table -->
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <h2 class="section-title">变动记录</h2>
            <el-tag size="small" type="info" effect="plain" round>{{ events.length }} 条</el-tag>
          </div>

          <el-table :data="events" style="width: 100%">
            <el-table-column label="日期" width="125">
              <template #default="{ row }">
                <span class="mono">{{ row.occurredOn }}</span>
              </template>
            </el-table-column>

            <el-table-column label="变动类型" width="110">
              <template #default="{ row }">
                <el-tag
                  size="small"
                  effect="light"
                  round
                  :type="
                    row.type === 'valuation'
                      ? 'primary'
                      : row.type === 'redeem_all'
                        ? 'warning'
                        : 'info'
                  "
                >
                  {{ eventTypeLabels[row.type as HoldingEventType] }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column label="记录人" min-width="110">
              <template #default="{ row }">
                {{ row.createdByNickname }}{{ row.createdByStatus === 'removed' ? '（已移出）' : '' }}
              </template>
            </el-table-column>

            <el-table-column label="金额" align="right" width="140">
              <template #default="{ row }">
                <AmountText :cents="row.amountCents" mode="plain" class="event-amt" />
              </template>
            </el-table-column>

            <el-table-column label="操作" align="center" width="105">
              <template #default="{ row }">
                <div v-if="row.canEdit" class="event-actions">
                  <el-button
                    text
                    circle
                    size="small"
                    @click="openEditEventModal(row as EnrichedHoldingEvent)"
                  >
                    <Pencil :size="15" :stroke-width="1.75" />
                  </el-button>
                  <el-button
                    v-if="row.type !== 'buy_initial'"
                    text
                    circle
                    size="small"
                    type="danger"
                    @click="handleDeleteEvent(row as EnrichedHoldingEvent)"
                  >
                    <Trash2 :size="15" :stroke-width="1.75" />
                  </el-button>
                </div>
                <span v-else class="field-hint">只读</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-card>
    </template>

    <!-- Create / Edit Event ElDialog -->
    <el-dialog
      v-model="eventModalOpen"
      :title="
        editingEvent
          ? `编辑${eventTypeLabels[editingEvent.type]}`
          : eventTypeLabels[eventForm.type]
      "
      width="460px"
      align-center
      destroy-on-close
      class="responsive-dialog"
    >
      <div class="stack-md">
        <FieldErrors :summary="eventError" />

        <div v-if="eventConflict">
          <el-button size="small" plain type="primary" @click="eventModalOpen = false; loadDetail()">
            <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
            刷新最新数据
          </el-button>
        </div>

        <el-form label-position="top" @submit.prevent="handleSaveEvent">
          <el-form-item label="日期" required>
            <el-date-picker
              v-model="eventForm.occurredOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              :disabled-date="disableFutureDate"
            />
          </el-form-item>

          <el-alert
            v-if="backdatedHint"
            type="warning"
            :title="backdatedHint"
            show-icon
            :closable="false"
            style="margin-bottom: 14px"
          />

          <el-form-item
            :label="
              (editingEvent?.type ?? eventForm.type) === 'valuation'
                ? '最新市值（元，可填 0）'
                : (editingEvent?.type ?? eventForm.type) === 'redeem_part' ||
                    (editingEvent?.type ?? eventForm.type) === 'redeem_all'
                  ? '到账金额（元）'
                  : '金额（元）'
            "
            required
          >
            <el-input v-model="eventForm.amount" inputmode="decimal" placeholder="0.00" class="mono">
              <template #prefix><span class="mono">¥</span></template>
            </el-input>
          </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <div class="row-wrap justify-end">
          <el-button @click="eventModalOpen = false">取消</el-button>
          <el-button type="primary" :loading="eventSubmitting" @click="handleSaveEvent">
            保存
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Edit Holding Info ElDialog -->
    <el-dialog
      v-model="infoModalOpen"
      title="编辑理财产品信息"
      width="500px"
      align-center
      destroy-on-close
      class="responsive-dialog"
    >
      <div class="stack-md">
        <FieldErrors :summary="infoError" />

        <div v-if="infoConflict">
          <el-button size="small" plain type="primary" @click="infoModalOpen = false; loadDetail()">
            <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
            刷新最新数据
          </el-button>
        </div>

        <el-form label-position="top" @submit.prevent="handleSaveInfo">
          <el-form-item label="产品名称" required>
            <el-input v-model="infoForm.name" maxlength="20" />
          </el-form-item>

          <div class="form-grid form-grid-2">
            <el-form-item label="所属机构" required>
              <el-select v-model="infoForm.institutionId" style="width: 100%">
                <el-option
                  v-for="inst in dict.institutions"
                  :key="inst.id"
                  :label="inst.name"
                  :value="inst.id"
                />
              </el-select>
            </el-form-item>

            <el-form-item label="产品类型" required>
              <el-select v-model="infoForm.type" style="width: 100%">
                <el-option label="活期类" value="demand" />
                <el-option label="定期类" value="fixed" />
                <el-option label="基金" value="fund" />
              </el-select>
            </el-form-item>
          </div>

          <el-form-item label="持有人" required>
            <el-select v-model="infoForm.ownerUserId" style="width: 100%">
              <el-option
                v-for="member in dict.members"
                :key="member.id"
                :label="`${member.nickname}${member.status === 'removed' ? '（已移出）' : ''}`"
                :value="member.id"
                :disabled="member.status === 'removed' && member.id !== holding?.ownerUserId"
              />
            </el-select>
          </el-form-item>

          <el-form-item v-if="infoForm.type === 'fixed'" label="到期日" required>
            <el-date-picker
              v-model="infoForm.maturityOn"
              type="date"
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
            />
          </el-form-item>

          <el-form-item label="备注">
            <el-input v-model="infoForm.note" maxlength="50" clearable />
          </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <div class="row-wrap justify-end">
          <el-button @click="infoModalOpen = false">取消</el-button>
          <el-button type="primary" :loading="infoSubmitting" @click="handleSaveInfo">
            保存
          </el-button>
        </div>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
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
</style>
