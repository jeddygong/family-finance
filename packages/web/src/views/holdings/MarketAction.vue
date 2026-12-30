<script setup lang="ts">
import { computed } from 'vue';
import { Pencil, RefreshCw, Settings2 } from 'lucide-vue-next';
import type { EnrichedHolding } from '../../api/holdings';
import { isDemo } from '../../demo-mode';
import { useAuthStore } from '../../stores/auth';
import { useI18n } from '../../i18n';
import { marketPresentation } from './marketDisplay';

const props = defineProps<{ holding: EnrichedHolding; busy: string; disabled: boolean; compact?: boolean }>();
const emit = defineEmits<{ manual: []; units: []; sync: [holding: EnrichedHolding] }>();
const auth = useAuthStore();
const { t } = useI18n();
const state = computed(() => props.holding.market &&
  marketPresentation(props.holding.market, props.holding.type, auth.today, auth.isAdmin));
const running = computed(() => props.busy === props.holding.id);

function act() {
  if (state.value?.action === 'sync') emit('sync', props.holding);
  else if (state.value?.action === 'units') emit('units');
  else emit('manual');
}
</script>

<template>
  <template v-if="!isDemo && holding.canEdit && holding.summary.status === 'active'">
    <RouterLink v-if="state?.action === 'settings'" to="/settings#market-data" class="market-action">
      <el-button size="small" type="primary" :plain="!compact" :link="compact" :icon="compact ? undefined : Settings2">
        {{ state.button }}
      </el-button>
    </RouterLink>
    <el-button
      v-else-if="state?.action !== 'none'"
      class="market-action" size="small" type="primary" :plain="!compact" :link="compact"
      :icon="compact ? undefined : state?.action === 'sync' ? RefreshCw : Pencil"
      :loading="running" :disabled="disabled || !!busy" :aria-label="running ? t('quotes.refreshing') : undefined"
      @click="act"
    >
      {{ state?.button ?? t('quotes.manualUpdate') }}
    </el-button>
  </template>
</template>
