<script setup lang="ts">
import type { MarketQuota, MarketTestResult } from '@family-finance/shared';
import { PlugZap } from 'lucide-vue-next';
import { useI18n } from '../../i18n';

defineProps<{
  quota: MarketQuota;
  disabled: boolean;
  testing?: boolean;
  dialogSource?: string;
  perGram?: boolean;
  result?: MarketTestResult;
}>();
defineEmits<{ test: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="stack-xs">
    <div class="row-wrap">
      <el-button
        plain
        :disabled="disabled"
        :loading="testing"
        :aria-haspopup="dialogSource ? 'dialog' : undefined"
        :aria-label="dialogSource ? `${t('market.test')} · ${dialogSource}` : undefined"
        @click="$emit('test')"
      >
        <PlugZap v-if="!testing" :size="15" style="margin-right: 5px" />
        {{ t('market.test') }}
      </el-button>
      <span class="field-hint" :class="{ exhausted: quota.used >= quota.limit }">
        {{ t('market.quota', { used: quota.used, limit: quota.limit, perMinute: quota.perMinute }) }}
      </span>
    </div>
    <div v-if="result" role="status" class="result row-wrap" :class="{ success: result.ok }">
      <template v-if="result.ok">
        <span>{{ t('market.testOk') }}</span>
        <template v-if="result.symbol">
          <span class="mono">{{ result.symbol }}</span>
          <span class="mono">
            {{ result.unitPrice }} {{ perGram && result.currency ? t('market.perGram', { currency: result.currency }) : result.currency }}
          </span>
          <time v-if="result.date" class="mono" :datetime="result.date">{{ result.date }}</time>
        </template>
      </template>
      <template v-else>{{ t(`market.error.${result.error ?? 'unavailable'}`) }}</template>
    </div>
  </div>
</template>

<style scoped>
.exhausted { color: var(--color-amber); }
.result { row-gap: 0; font-size: 13px; color: var(--color-rose-deep); }
.success { color: var(--color-emerald); }
</style>
