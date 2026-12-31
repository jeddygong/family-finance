<script setup lang="ts">
import type { MarketSettings } from '@family-finance/shared';
import { Landmark } from 'lucide-vue-next';
import { ref, watchEffect } from 'vue';
import { useI18n } from '../../i18n';
import { canToggleChinaSource, chinaSources, hasChinaSource, type ChinaProvider, type ChinaToggle } from './marketSettings';
import ChinaLookupDialog from './ChinaLookupDialog.vue';
import MarketConnection from './MarketConnection.vue';

const props = defineProps<{
  saved: MarketSettings;
  supported: boolean;
  busy: boolean;
  saving?: string;
}>();
defineEmits<{ toggle: [field: ChinaToggle]; activity: [] }>();
const { t } = useI18n();
const selected = ref<ChinaProvider>();

watchEffect(() => {
  if (selected.value && (!props.supported || !hasChinaSource(props.saved, selected.value))) {
    selected.value = undefined;
  }
});
</script>

<template>
  <section class="stack-sm" aria-labelledby="market-china">
    <h3 id="market-china" class="row-wrap">
      <Landmark :size="16" class="accent" />
      {{ t('market.china') }}
    </h3>
    <span class="field-hint">{{ t(supported ? 'market.chinaUsage' : 'market.cnyOnly') }}</span>
    <div
      v-for="(provider, field) in chinaSources"
      :key="provider"
      class="source stack-xs"
      role="group"
      :aria-label="t(`market.provider.${provider}`)"
    >
      <div class="row-between">
        <div class="row-wrap">
          <label :for="'market-' + provider">{{ t(`market.provider.${provider}`) }}</label>
          <el-tag v-if="provider === 'eastmoney'" size="small">{{ t('market.noKey') }}</el-tag>
          <el-tag v-else-if="provider === 'chinawealth' && supported && !saved.chinaWealthAvailable" type="info" size="small">
            {{ t('market.needsSetup') }}
          </el-tag>
        </div>
        <el-switch
          :id="'market-' + provider"
          :aria-label="t(`market.provider.${provider}`)"
          :model-value="!!saved[field]"
          :loading="saving === field"
          :disabled="busy || !canToggleChinaSource(saved, field, supported)"
          @change="$emit('toggle', field)"
        />
      </div>
      <template v-if="supported">
        <span v-if="provider === 'eastmoney'" class="field-hint">
          {{ t('market.chinaHint') }}
          <a href="https://about.eastmoney.com/home/protocol" target="_blank" rel="noopener noreferrer">{{ t('market.chinaTerms') }} ↗</a>
        </span>
        <template v-else-if="provider === 'chinawealth'">
          <span class="field-hint">{{ t('market.chinaWealthHint') }}</span>
          <div><RouterLink class="field-hint" to="/holdings/bank-mappings">{{ t('mapping.manage') }} →</RouterLink></div>
          <span v-if="!saved.chinaWealthAvailable" class="field-hint">{{ t('market.chinaWealthMissing') }}</span>
        </template>
        <template v-else>
          <span class="field-hint">{{ t('market.banksHint') }}</span>
          <span v-if="!saved.cmbAvailable" class="field-hint">{{ t('market.cmbMissing') }}</span>
        </template>
        <MarketConnection
          v-if="hasChinaSource(saved, provider)"
          :quota="saved.quotas[provider]"
          :dialog-source="t(`market.provider.${provider}`)"
          :disabled="busy"
          @test="selected = provider"
        />
      </template>
    </div>
    <ChinaLookupDialog
      v-if="selected"
      :key="selected"
      :provider="selected"
      :saved="saved"
      @close="selected = undefined"
      @activity="$emit('activity')"
    />
  </section>
</template>

<style scoped>
h3 { margin: 0; min-height: 32px; font-size: 14px; }
.accent, a { color: var(--color-accent); }
a { white-space: nowrap; }
.el-switch { flex-shrink: 0; }
.source { overflow-wrap: anywhere; }
.source > .row-between > .row-wrap { min-width: 0; }
.source + .source { border-top: 1px solid var(--color-divider); padding-top: 0.65rem; }
</style>
