<script setup lang="ts">
import type { MarketQuota, MarketTestResult } from '@family-finance/shared';
import { Coins } from 'lucide-vue-next';
import { useI18n } from '../../i18n';
import MarketConnection from './MarketConnection.vue';

defineProps<{
  enabled?: boolean;
  quota?: MarketQuota;
  busy: boolean;
  saving: boolean;
  testing: boolean;
  result?: MarketTestResult;
}>();
defineEmits<{ toggle: []; test: [] }>();
const { t } = useI18n();
</script>

<template>
  <section class="gold-section stack-sm" aria-labelledby="market-gold">
    <div class="row-between">
      <div class="row-wrap">
        <h3 id="market-gold" class="row-wrap">
          <Coins :size="16" class="accent" />
          {{ t('market.gold') }}
        </h3>
        <el-tag size="small">{{ t('market.noKey') }}</el-tag>
        <a href="https://xaus.com/api/" target="_blank" rel="noopener noreferrer" class="field-hint">
          {{ t('market.provider.xaus') }} ↗
        </a>
      </div>
      <el-switch
        :aria-label="t('market.gold')"
        aria-describedby="market-gold-hint"
        :model-value="!!enabled"
        :loading="saving"
        :disabled="busy || !quota"
        @change="$emit('toggle')"
      />
    </div>
    <span id="market-gold-hint" class="field-hint">{{ t('market.goldHint') }}</span>
    <MarketConnection
      v-if="enabled && quota"
      per-gram
      :quota="quota"
      :disabled="busy"
      :testing="testing"
      :result="result"
      @test="$emit('test')"
    />
  </section>
</template>

<style scoped>
.gold-section { border-top: 1px solid var(--color-border); padding-top: 1rem; }
h3 { margin: 0; font-size: 14px; }
.accent, a { color: var(--color-accent); }
.el-switch { flex-shrink: 0; }
</style>
