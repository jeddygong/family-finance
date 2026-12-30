<script setup lang="ts">
import { computed } from 'vue';
import { Clock3, RefreshCw } from 'lucide-vue-next';
import { MARKET_SYNC_TIME, type MarketSettings } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { hasMarketSource } from './marketSettings';

const props = defineProps<{
  saved: MarketSettings;
  timezone?: string;
  busy: boolean;
  changed: boolean;
  saving: boolean;
  syncing: boolean;
}>();
defineEmits<{ toggle: []; sync: [] }>();
const { t, locale } = useI18n();
const enabled = computed(() => hasMarketSource(props.saved));
const lastAttempt = computed(() => {
  const stamp = props.saved.lastSyncAt;
  if (!stamp) return '';
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: props.timezone,
  }).format(new Date(stamp));
});
</script>

<template>
  <section class="sync-section stack-sm" aria-labelledby="market-sync">
    <div class="row-between row-wrap">
      <h3 id="market-sync" class="row-wrap">
        <Clock3 :size="16" class="accent" />
        {{ t('market.syncSettings') }}
      </h3>
      <el-button
        type="primary"
        :loading="syncing"
        :disabled="busy || changed || !enabled"
        aria-describedby="market-sync-hint"
        @click="$emit('sync')"
      >
        <RefreshCw v-if="!syncing" :size="15" class="refresh-icon" />
        {{ t('market.syncNow') }}
      </el-button>
    </div>
    <div class="sync-fields">
      <div class="sync-field">
        <label for="market-auto">{{ t('market.daily') }}</label>
        <el-switch
          id="market-auto"
          :model-value="enabled && saved.autoSync"
          :loading="saving"
          :disabled="busy || !enabled"
          @change="$emit('toggle')"
        />
      </div>
      <div class="sync-field">
        <span>{{ t('market.syncTime') }}</span>
        <span class="sync-value"><time>{{ MARKET_SYNC_TIME }}</time> · {{ timezone }}</span>
      </div>
      <div class="sync-field">
        <span>{{ t('market.lastAttempt') }}</span>
        <time v-if="saved.lastSyncAt" class="sync-value" :datetime="saved.lastSyncAt">{{ lastAttempt }}</time>
        <span v-else class="field-hint">{{ t('market.neverSynced') }}</span>
      </div>
    </div>
    <span id="market-sync-hint" class="field-hint">
      {{ t(changed ? 'market.saveBeforeSync' : enabled ? 'market.syncHint' : 'market.enableSource') }}
    </span>
  </section>
</template>

<style scoped>
.sync-section { border-top: 1px solid var(--color-border); padding-top: 1rem; }
h3 { margin: 0; font-size: 14px; }
.accent { color: var(--color-accent); }
.refresh-icon { margin-right: 0.35rem; }
.sync-fields { display: grid; gap: 0.7rem; }
.sync-field { display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; }
.sync-value { color: var(--color-ink); font-variant-numeric: tabular-nums; text-align: right; }
.sync-field > :first-child { color: var(--color-muted); font-size: 13px; }
.el-switch { flex-shrink: 0; }
@container (max-width: 400px) {
  .sync-field:not(:first-child) { flex-direction: column; align-items: flex-start; gap: 0.1rem; }
  .sync-value { text-align: left; }
}
@container (min-width: 740px) {
  .sync-fields { grid-template-columns: 1fr 1.5fr 1.5fr; gap: 1.2rem; }
  .sync-field { flex-direction: column; align-items: flex-start; justify-content: flex-start; }
  .sync-field + .sync-field { border-left: 1px solid var(--color-border); padding-left: 1.2rem; }
  .sync-value { line-height: 32px; text-align: left; }
}
</style>
