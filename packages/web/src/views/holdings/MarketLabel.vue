<script setup lang="ts">
import { computed } from 'vue';
import type { HoldingMarketStatus, HoldingType } from '@family-finance/shared';
import { useAuthStore } from '../../stores/auth';
import { useI18n } from '../../i18n';
import { marketLabel, marketPresentation } from './marketDisplay';

const props = defineProps<{ market: HoldingMarketStatus; type: HoldingType; valuationDate?: string | null; detail?: boolean }>();
const { t } = useI18n();
const auth = useAuthStore();
const state = computed(() => marketPresentation(props.market, props.type, auth.today, auth.isAdmin));
</script>

<template>
  <span class="quote" :class="state.tone" :title="marketLabel(market, type)">
    {{ state.label }}
    <template v-if="!detail && market.mode === 'ready'">
      <span v-if="market.quoteDate && market.quoteDate !== valuationDate"> · {{ market.quoteDate }}</span>
      <span v-if="state.tone === 'failed' && market.error" class="issue">{{ t(`market.error.${market.error}`) }}</span>
    </template>
  </span>
</template>

<style scoped>
.quote { color: var(--color-muted); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.quote::before { content: ''; display: inline-block; width: 0.5em; height: 0.5em; margin-right: 0.4em; vertical-align: 0.12em; background: currentColor; border-radius: 50%; }
.ready { color: var(--color-emerald); }
.warning { color: var(--color-amber); }
.pending { color: var(--color-accent); }
.failed { color: var(--el-color-danger); }
.issue { display: block; }
</style>
