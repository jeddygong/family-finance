<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-vue-next';
import {
  MAX_HOLDING_NAME_LENGTH,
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
import HoldingTypeSelect from '../../components/business/HoldingTypeSelect.vue';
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
} from '../../i18n/domain';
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
const { t } = useI18n();
const { currencyCode, currencySymbol, amountPlaceholder, amountInputMode } = useMoney();

const holdingId = String(route.params.id ?? '');
const loading = ref(true);
const loadError = ref('');
const holding = ref<EnrichedHolding | null>(null);
const summary = ref<HoldingComputedSummary | null>(null);
const events = ref<EnrichedHoldingEvent[]>([]);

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
  const hint = getBackdatedBeforeValuationHint(
    eventForm.occurredOn,
    events.value.map((item) => ({ ...item, deletedAt: null })),
    editingEvent.value?.id,
  );
  return hint ? localizeMessage(hint) : '';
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
    loadError.value = error instanceof ApiError ? error.message : t('holdingDetail.loadError');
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
  eventForm.amount = centsToDecimalString(item.amountCents, currencyCode.value);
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
        currency: currencyCode.value,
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
        currency: currencyCode.value,
      });

  if (localErrors.length > 0) {
    eventError.value = localErrors[0]?.message ?? t('common.checkInput');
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
  const label = holdingEventLabel(item.type);
  const confirmed = await ui.confirm({
    title: t('holdingDetail.deleteEventTitle'),
    message: t('holdingDetail.deleteEventMsg', { date: item.occurredOn, type: label }),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    const targetHoldingId = holding.value.id;
    await deleteHoldingEvent(targetHoldingId, item.id);
    await loadDetail();
    undo.show({
      message: t('holdingDetail.deletedEventToast', { type: label }),
      onRestore: async () => {
        await restoreHoldingEvent(targetHoldingId, item.id);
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
  const displayName = demoAwareLabel(target.name);
  const confirmed = await ui.confirm({
    title: t('holdingDetail.deleteHoldingTitle'),
    message: t('holdingDetail.deleteHoldingMsg', { name: displayName }),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteHolding(target.id);
    undo.show({
      message: t('holdingDetail.deletedHoldingToast', { name: displayName }),
      onRestore: async () => {
        await restoreHolding(target.id);
        await router.replace(`/holdings/${target.id}`);
      },
    });
    await router.replace('/holdings');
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
        <RouterLink to="/holdings">
          <el-button text>
            <ArrowLeft :size="16" :stroke-width="1.75" class="btn-ico" />
            {{ t('nav.holdings') }}
          </el-button>
        </RouterLink>
        <div v-if="holding">
          <p class="eyebrow">
            {{ institutionLabel(holding.institutionName) }} · {{ holdingTypeLabel(holding.type) }}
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
        <el-button size="small" type="danger" plain @click="handleDeleteHolding">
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
        </div>
        <div class="metric-card">
          <span class="metric-label">{{ t('holdingDetail.kpiBought') }}</span>
          <AmountText :cents="summary.totalBoughtCents" mode="plain" class="metric-value" />
        </div>
        <div class="metric-card">
          <span class="metric-label">{{ t('holdingDetail.kpiRedeemed') }}</span>
          <AmountText :cents="summary.totalRedeemedCents" mode="plain" class="metric-value" />
        </div>
        <div class="metric-card">
          <span class="metric-label">{{ t('holdingDetail.kpiGain') }}</span>
          <AmountText
            :cents="summary.cumulativeGainCents"
            mode="holding-gain"
            class="metric-value"
          />
        </div>
      </div>

      <!-- Quick Action Bar -->
      <el-card v-if="holding.canEdit && summary.status === 'active'" shadow="never">
        <div class="row-wrap">
          <el-button type="primary" @click="openCreateEventModal('buy_more')">
            <Plus :size="15" :stroke-width="2" class="btn-ico" />
            {{ holdingEventLabel('buy_more') }}
          </el-button>
          <el-button plain type="primary" @click="openCreateEventModal('valuation')">
            {{ holdingEventLabel('valuation') }}
          </el-button>
          <el-button plain @click="openCreateEventModal('redeem_part')">
            {{ holdingEventLabel('redeem_part') }}
          </el-button>
          <el-button plain type="warning" @click="openCreateEventModal('redeem_all')">
            {{ holdingEventLabel('redeem_all') }}
          </el-button>
        </div>
      </el-card>

      <!-- Basic Info via ElDescriptions -->
      <el-card shadow="never">
        <el-descriptions :column="2" border>
          <el-descriptions-item :label="t('holdingDetail.owner')">
            {{ demoAwareLabel(holding.ownerNickname)
            }}{{ holding.ownerStatus === 'removed' ? t('common.removedSuffix') : '' }}
          </el-descriptions-item>
          <el-descriptions-item :label="t('holdingDetail.firstBought')">
            <span class="mono">{{ holding.firstBoughtOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item :label="t('holdingDetail.lastValuation')">
            <span class="mono">{{ summary.lastValueUpdatedOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="holding.maturityOn" :label="t('holdingDetail.maturityDate')">
            <span class="mono">{{ holding.maturityOn }}</span>
          </el-descriptions-item>
          <el-descriptions-item v-if="holding.note" :label="t('holdingDetail.note')" :span="2">
            {{ demoAwareLabel(holding.note) }}
          </el-descriptions-item>
        </el-descriptions>
      </el-card>

      <!-- Event History Table -->
      <el-card shadow="never">
        <div class="stack-md">
          <div class="row-between">
            <h2 class="section-title">{{ t('holdingDetail.eventsTitle') }}</h2>
            <el-tag size="small" type="info" effect="plain" round>
              {{ t('holdingDetail.eventsCount', { count: events.length }) }}
            </el-tag>
          </div>

          <el-table :data="events" style="width: 100%">
            <el-table-column :label="t('holdingDetail.colDate')" width="125">
              <template #default="{ row }">
                <span class="mono">{{ row.occurredOn }}</span>
              </template>
            </el-table-column>

            <el-table-column :label="t('holdingDetail.colEventType')" width="130">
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
                  {{ holdingEventLabel(row.type as HoldingEventType) }}
                </el-tag>
              </template>
            </el-table-column>

            <el-table-column :label="t('holdingDetail.colRecorder')" min-width="110">
              <template #default="{ row }">
                {{ demoAwareLabel(row.createdByNickname)
                }}{{ row.createdByStatus === 'removed' ? t('common.removedSuffix') : '' }}
              </template>
            </el-table-column>

            <el-table-column :label="t('holdingDetail.colAmount')" align="right" width="140">
              <template #default="{ row }">
                <AmountText :cents="row.amountCents" mode="plain" class="event-amt" />
              </template>
            </el-table-column>

            <el-table-column :label="t('common.actions')" align="center" width="105">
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
                <span v-else class="field-hint">{{ t('common.readOnly') }}</span>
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
          ? t('holdingDetail.editEventTitle', { type: holdingEventLabel(editingEvent.type) })
          : holdingEventLabel(eventForm.type)
      "
      width="460px"
      align-center
      destroy-on-close
      class="responsive-dialog"
    >
      <div class="stack-md">
        <FieldErrors :summary="eventError" />

        <div v-if="eventConflict">
          <el-button
            size="small"
            plain
            type="primary"
            @click="eventModalOpen = false; loadDetail()"
          >
            <RefreshCw :size="14" :stroke-width="1.75" class="btn-ico" />
            {{ t('common.refreshLatest') }}
          </el-button>
        </div>

        <el-form label-position="top" @submit.prevent="handleSaveEvent">
          <el-form-item :label="t('common.date')" required>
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
                ? t('holdings.valuationAmountLabel')
                : (editingEvent?.type ?? eventForm.type) === 'redeem_part' ||
                    (editingEvent?.type ?? eventForm.type) === 'redeem_all'
                  ? t('holdings.redeemAmountLabel')
                  : t('common.amountWithCurrency')
            "
            required
          >
            <el-input
              v-model="eventForm.amount"
              :inputmode="amountInputMode"
              :placeholder="amountPlaceholder"
              class="mono"
            >
              <template #prefix><span class="mono">{{ currencySymbol }}</span></template>
            </el-input>
          </el-form-item>
        </el-form>
      </div>

      <template #footer>
        <div class="row-wrap justify-end">
          <el-button @click="eventModalOpen = false">{{ t('common.cancel') }}</el-button>
          <el-button type="primary" :loading="eventSubmitting" @click="handleSaveEvent">
            {{ t('common.save') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Edit Holding Info ElDialog -->
    <el-dialog
      v-model="infoModalOpen"
      :title="t('holdingDetail.editInfoTitle')"
      width="500px"
      align-center
      destroy-on-close
      class="responsive-dialog"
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
              <HoldingTypeSelect v-model="infoForm.type" />
            </el-form-item>
          </div>

          <el-form-item :label="t('holdingCreate.ownerLabel')" required>
            <el-select v-model="infoForm.ownerUserId" style="width: 100%">
              <el-option
                v-for="member in dict.members"
                :key="member.id"
                :label="`${demoAwareLabel(member.nickname)}${member.status === 'removed' ? t('common.removedSuffix') : ''}`"
                :value="member.id"
                :disabled="member.status === 'removed' && member.id !== holding?.ownerUserId"
              />
            </el-select>
          </el-form-item>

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
    </el-dialog>
  </section>
</template>

<style scoped>
.page-header {
  overflow-wrap: anywhere;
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
</style>
