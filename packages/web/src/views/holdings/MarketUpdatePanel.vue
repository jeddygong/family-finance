<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { ChevronDown, RefreshCw } from 'lucide-vue-next';
import type { EnrichedHolding } from '../../api/holdings';
import HoldingEventDialog from '../../components/business/HoldingEventDialog.vue';
import { isDemo } from '../../demo-mode';
import { sampleMarketUpdate } from '../../demo/market';
import { useI18n } from '../../i18n';
import { demoAwareLabel, institutionLabel } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { updateStatus } from './marketDisplay';

const props = defineProps<{ holdings: EnrichedHolding[]; syncing: string; disabled: boolean; hidden?: boolean }>();
const emit = defineEmits<{ retryFailed: []; refresh: [item: EnrichedHolding]; saved: [] }>();
const auth = useAuthStore();
const { t, locale } = useI18n();
const expanded = ref(false);
const editor = shallowRef<EnrichedHolding>();
const editing = ref(false);
const busy = computed(() => props.disabled || !!props.syncing || editing.value);
const clock = computed(() => new Intl.DateTimeFormat(locale.value, {
  timeZone: auth.family?.timezone, dateStyle: 'medium', timeStyle: 'short',
}));
const rows = computed(() => props.holdings.map(holding => {
  const item = isDemo ? sampleMarketUpdate(holding) : holding;
  return { item, state: updateStatus(item.market, item.type, auth.today) };
}));
const counts = computed(() => {
  const stats = { valued: 0, waiting: 0, failed: 0, paused: 0, retry: 0 };
  for (const { item, state } of rows.value) {
    if (item.summary.lastValuationOn === auth.today) stats.valued++;
    if (state.kind === 'waiting' || state.kind === 'failed' || state.kind === 'paused') stats[state.kind]++;
    if (item.canEdit && state.retry) stats.retry++;
  }
  return stats;
});

function editValue(item: EnrichedHolding) {
  editor.value = item;
  editing.value = true;
}
</script>

<template>
  <section class="card market-updates" :aria-label="t('updates.title')">
    <header class="row-between">
      <div class="row-wrap">
        <h2 class="section-title">{{ t('updates.title') }}</h2>
        <span class="field-hint">{{ t('updates.valued', { current: counts.valued, total: rows.length }) }}</span>
        <span v-if="counts.waiting" class="badge badge-accent">{{ t('updates.waiting', { count: counts.waiting }) }}</span>
        <span v-if="counts.failed" class="badge failed">{{ t('quotes.failed', { count: counts.failed }) }}</span>
        <span v-if="counts.paused" class="badge badge-amber">{{ t('updates.pausedCount', { count: counts.paused }) }}</span>
      </div>
      <div class="row-wrap">
        <button
          v-if="!isDemo && counts.retry" type="button" class="btn btn-soft btn-sm" :disabled="busy"
          @click="emit('retryFailed')"
        >
          <RefreshCw :size="14" /> {{ t('updates.retry', { count: counts.retry }) }}
        </button>
        <button type="button" class="toggle" :aria-expanded="expanded" @click="expanded = !expanded">
          {{ t(expanded ? 'updates.close' : 'updates.open') }} <ChevronDown :size="16" />
        </button>
      </div>
    </header>
    <template v-if="expanded">
      <p class="field-hint">{{ t('updates.hint', { timezone: auth.family?.timezone ?? 'UTC' }) }}</p>
      <div class="columns headings" aria-hidden="true">
        <span>{{ t('holdings.colNameInst') }}</span>
        <span>{{ t('updates.valuation') }}</span>
        <span>{{ t('updates.quote') }}</span>
        <span>{{ t('updates.success') }}</span>
        <span>{{ t('updates.status') }}</span>
        <span>{{ t('common.actions') }}</span>
      </div>
      <article v-for="{ item, state } in rows" :key="item.id" class="columns product">
        <RouterLink class="identity stack-xs" :to="{ name: 'holding-detail', params: { id: item.id } }">
          <strong>{{ demoAwareLabel(item.name) }}</strong>
          <span class="field-hint">{{ institutionLabel(item.institutionName) }} · {{ demoAwareLabel(item.ownerNickname) }}</span>
        </RouterLink>
        <div class="date">
          <span class="field-hint">{{ t('updates.valuation') }}</span>
          <span class="mono">{{ item.summary.lastValuationOn ?? '—' }}</span>
        </div>
        <div class="date">
          <span class="field-hint">{{ t('updates.quote') }}</span>
          <span class="mono">{{ item.market?.quoteDate ?? '—' }}</span>
        </div>
        <div class="date success">
          <span class="field-hint">{{ t('updates.success') }}</span>
          {{ item.market?.lastSuccessAt ? clock.format(new Date(item.market.lastSuccessAt)) : '—' }}
        </div>
        <div class="status stack-xs">
          <span class="badge" :class="state.kind">{{ state.label }}</span>
          <span v-if="item.market?.pausedUntil" class="field-hint">
            {{ t('updates.resume', { time: clock.format(new Date(item.market.pausedUntil)) }) }}
          </span>
          <span v-else-if="state.kind === 'failed' && item.market?.error" class="field-hint">
            {{ t(`market.error.${item.market.error}`) }} {{ t('quotes.retained') }}
          </span>
          <span v-else-if="item.market?.provider" class="field-hint">
            {{ t(`market.provider.${item.market.provider}`) }}
          </span>
        </div>
        <div class="actions">
          <template v-if="!isDemo && item.canEdit">
            <button
              v-if="state.retry || state.kind === 'pending'" type="button" class="link"
              :disabled="busy" @click="emit('refresh', item)"
            >
              {{ t(syncing === item.id ? 'quotes.refreshing' : state.retry ? 'quotes.retry' : 'updates.check') }}
            </button>
            <button
              v-else-if="state.kind === 'manual' && !hidden" type="button" class="link"
              :disabled="busy" @click="editValue(item)"
            >
              {{ item.market?.mode === 'missing_units'
                ? t(item.type === 'gold' ? 'quotes.fillWeight' : 'quotes.fillUnits') : t('updates.record') }}
            </button>
          </template>
          <RouterLink class="link" :to="{ name: 'holding-detail', params: { id: item.id } }">
            {{ t('updates.view') }}
          </RouterLink>
        </div>
      </article>
    </template>
    <HoldingEventDialog
      v-if="editing && editor && !hidden" v-model="editing" :holding="editor" initial-type="valuation"
      :initial-units="editor.market?.mode === 'missing_units'" quick
      @saved="emit('saved')" @refresh="emit('saved')"
    />
  </section>
</template>

<style scoped>
.market-updates { container-type: inline-size; min-width: 0; overflow-wrap: anywhere; }
header { flex-wrap: wrap; gap: 0.25rem 1rem; }
h2 { margin-right: 0.35rem; }
.link, .toggle {
  color: var(--color-accent);
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  border: 0;
  background: transparent;
  padding: 0;
  font-size: 13px;
  font-weight: 600;
  min-height: 32px;
}
.link:disabled { opacity: 0.6; cursor: wait; }
.toggle[aria-expanded="true"] svg { transform: rotate(180deg); }
.columns {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) repeat(2, 5.75rem) minmax(0, 1.15fr) minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 0.8rem;
  align-items: center;
  font-size: 13px;
  padding: 0.85rem 0;
}
.headings { color: var(--color-muted); font-size: 12px; }
.headings span:last-child { text-align: right; }
.product { border-top: 1px solid var(--color-divider); }
.product:last-of-type { padding-bottom: 0; }
.identity:hover, .identity:focus-visible { color: var(--color-accent); }
.date .field-hint {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.status { align-items: flex-start; }
.badge { white-space: normal; }
.current { color: var(--color-emerald); background: var(--color-emerald-bg); }
.waiting, .pending { color: var(--color-accent); }
.failed { color: var(--color-rose); background: var(--color-rose-bg); }
.paused, .protected { color: var(--color-amber); background: var(--color-amber-bg); }
.actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 0 0.7rem; }
@container (max-width: 820px) {
  .headings { display: none; }
  .product { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.6rem; }
  .identity, .status, .success, .actions { grid-column: 1 / -1; }
  .status { grid-row: 2; flex-direction: row; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .date .field-hint {
    position: static;
    display: block;
    width: auto;
    height: auto;
    clip-path: none;
  }
  .toggle, .link, .btn { min-height: 40px; }
  .actions { gap: 1rem; }
}
</style>
