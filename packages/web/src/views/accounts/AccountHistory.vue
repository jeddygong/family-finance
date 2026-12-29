<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ChevronRight, Download } from 'lucide-vue-next';
import { formatISODate, isDebtType, isIsoDate, type AccountHistoryItem, type AccountView } from '@family-finance/shared';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';
import { accountHistoryCsv, activityLabel, activityTypes, filterActivity } from './accountHistory';

const props = defineProps<{ account: AccountView; items: AccountHistoryItem[]; today: string }>();
const { t } = useI18n();
const { currencyCode, formatMoney, formatSignedProfit } = useMoney();
const route = useRoute();
const router = useRouter();

const opening = computed(() => isDebtType(props.account.type) ? -props.account.openingCents : props.account.openingCents);
const from = computed(() => isIsoDate(route.query.from) ? route.query.from : '');
const to = computed(() => isIsoDate(route.query.to) ? route.query.to : '');
const type = computed(() => activityTypes.find(value => value === route.query.activity) ?? '');
const filtered = computed(() => Boolean(from.value || to.value || type.value));
const wrongOrder = computed(() => Boolean(to.value && from.value > to.value));
const visible = computed(() => filterActivity(props.items, { from: from.value, to: to.value, type: type.value }));

// Keep the same interval and activity type when returning from a linked holding.
function setFilters(values: { from?: string; to?: string; activity?: string }) {
  void router.replace({ query: { ...route.query, ...values } });
}

function outsideAccount(date: Date) {
  const day = formatISODate(date);
  return day < props.account.openedOn || day > props.today;
}

function download() {
  if (isDemo || !visible.value.length) return;
  const csv = accountHistoryCsv(props.account, visible.value, currencyCode.value);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = t('accounts.history') + '-' + props.today + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
</script>

<template>
  <section class="card stack-md activity">
    <header class="row-between">
      <div class="stack-xs">
        <h2 class="accent-bar-title">{{ t('accounts.history') }}</h2>
        <span class="field-hint">
          {{ account.openedOn }} · {{ t('accounts.opening') }} <b class="mono">{{ formatMoney(opening) }}</b>
        </span>
      </div>
      <button v-if="!isDemo" class="btn btn-secondary btn-sm" :disabled="!visible.length" @click="download">
        <Download :size="14" /> {{ t('ledger.exportDetails') }}
      </button>
    </header>

    <div class="filters">
      <div class="field">
        <span class="field-label">{{ t('accounts.start') }}</span>
        <el-date-picker
          :model-value="from" type="date" value-format="YYYY-MM-DD" format="YYYY-MM-DD"
          :aria-label="t('accounts.start')"
          :placeholder="t('common.all')" :disabled-date="outsideAccount"
          @update:model-value="setFilters({ from: $event || undefined })"
        />
      </div>
      <div class="field">
        <span class="field-label">{{ t('accounts.end') }}</span>
        <el-date-picker
          :model-value="to" type="date" value-format="YYYY-MM-DD" format="YYYY-MM-DD"
          :aria-label="t('accounts.end')"
          :placeholder="t('common.all')" :disabled-date="outsideAccount"
          @update:model-value="setFilters({ to: $event || undefined })"
        />
      </div>
      <div class="field">
        <span class="field-label">{{ t('ledger.colType') }}</span>
        <el-select
          :model-value="type || 'all'"
          :aria-label="t('ledger.colType')"
          @update:model-value="setFilters({ activity: $event === 'all' ? undefined : $event })"
        >
          <el-option value="all" :label="t('common.all')" />
          <el-option v-for="key in activityTypes" :key="key" :value="key" :label="activityLabel(key)" />
        </el-select>
      </div>
      <button
        class="btn btn-ghost btn-sm"
        :disabled="!filtered"
        @click="setFilters({ from: undefined, to: undefined, activity: undefined })"
      >
        {{ t('accounts.clear') }}
      </button>
    </div>

    <span v-if="wrongOrder" role="alert" class="field-error-text">{{ t('accounts.invalidRange') }}</span>
    <div v-else-if="!visible.length" class="empty-state">
      {{ filtered ? t('accounts.noMatches') : t('accounts.noActivity') }}
    </div>
    <table v-else class="timeline">
      <thead>
        <tr>
          <th scope="col">{{ t('common.date') }}</th>
          <th scope="col">{{ t('ledger.colType') }}</th>
          <th scope="col">{{ t('accounts.change') }}</th>
          <th scope="col">{{ t('accounts.before') }}</th>
          <th scope="col">{{ t('accounts.after') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in visible" :key="item.type + item.id">
          <td class="mono field-hint">{{ item.occurredOn }}</td>
          <td>
            <div class="stack-xs">
              <strong v-if="item.type === 'transfer' && item.counterparty">
                {{ t(item.amountCents < 0 ? 'accounts.out' : 'accounts.in', { name: demoAwareLabel(item.counterparty) }) }}
              </strong>
              <strong v-else>{{ activityLabel(item.type) }}</strong>
              <RouterLink v-if="item.holdingId" :to="{ name: 'holding-detail', params: { id: item.holdingId } }">
                {{ demoAwareLabel(item.holdingName, t('nav.holdings')) }} <ChevronRight :size="13" />
              </RouterLink>
              <span v-if="item.note" class="field-hint">{{ demoAwareLabel(item.note) }}</span>
            </div>
          </td>
          <td>
            <div class="stack-xs">
              <strong class="mono" :class="{ incoming: item.amountCents > 0, outgoing: item.amountCents < 0 }">
                {{ formatSignedProfit(item.amountCents) }}
              </strong>
              <span v-if="item.feeCents" class="field-hint">
                {{ t('accounts.feeIncluded', { amount: formatMoney(item.feeCents) }) }}
              </span>
            </div>
          </td>
          <td>
            <span class="caption field-hint">{{ t('accounts.before') }}</span>
            <span class="mono">{{ formatMoney(item.beforeCents) }}</span>
          </td>
          <td>
            <span class="caption field-hint">{{ t('accounts.after') }}</span>
            <strong class="mono">{{ formatMoney(item.afterCents) }}</strong>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.activity { container-type: inline-size; overflow-wrap: anywhere; }
header { flex-wrap: wrap; }
.filters {
  display: grid;
  align-items: end;
  grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
  gap: 0.7rem;
}
.field { min-width: 0; }
.timeline {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 13px;
  text-align: right;
}
th {
  padding-bottom: 0.7rem;
  font-weight: 600;
  font-size: 12px;
  color: var(--color-muted);
}
th:first-child { width: 7rem; }
th:nth-child(-n+2), td:nth-child(-n+2) { text-align: left; }
td {
  padding: 0.9rem 0;
  border-top: 1px solid var(--color-divider);
}
td:nth-child(n+3) { padding-left: 0.6rem; }
a { font-size: 13px; font-weight: 600; color: var(--color-accent); }
a svg { vertical-align: middle; }
.incoming { color: var(--color-ledger-income); }
.outgoing { color: var(--color-ledger-expense); }
.caption { display: none; }

@container (max-width: 670px) {
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .filters button { justify-self: end; }
  .timeline, tbody { display: block; }
  thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  tbody tr {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem 0.6rem;
    border-top: 1px solid var(--color-divider);
    padding: 1rem 0;
  }
  tbody tr:last-child { padding-bottom: 0; }
  .timeline td { padding: 0; border-top: 0; }
  td:first-child { grid-column: 1 / -1; }
  td:nth-child(4) { text-align: left; }
  .caption { display: block; }
}
@container (max-width: 310px) {
  .filters { grid-template-columns: 1fr; }
  td:nth-child(n+3) { font-size: 12px; }
  td:nth-child(n+4) {
    grid-column: 1 / -1;
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .caption { flex-shrink: 0; }
}
</style>
