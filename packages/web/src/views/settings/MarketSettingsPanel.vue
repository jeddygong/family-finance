<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ChartNoAxesCombined, Earth, ShieldCheck } from 'lucide-vue-next';
import type {
  GlobalProvider,
  MarketProviderId,
  MarketSettings,
  MarketSettingsInput,
  MarketTestResult,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { fetchMarketSettings, saveMarketSettings, testMarketProvider } from '../../api/market';
import { useI18n, type MessageKey } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';
import { useMarketSync } from '../holdings/useMarketSync';
import ChinaMarketSettings from './ChinaMarketSettings.vue';
import GoldMarketSettings from './GoldMarketSettings.vue';
import MarketConnection from './MarketConnection.vue';
import MarketSyncSettings from './MarketSyncSettings.vue';
import {
  canToggleChinaSource, chinaSources, globalChange, hasChinaSource, hasMarketSource, keyProvider, removeKey, settingsChange, testInput,
  type ChinaToggle,
} from './marketSettings';

type Toggle = 'autoSync' | 'goldEnabled' | ChinaToggle;

const { t } = useI18n();
const auth = useAuthStore();
const ui = useUiStore();
const route = useRoute();
const saved = ref<MarketSettings>();
const loading = ref(false);
const saving = ref<Toggle | 'global' | 'remove'>();
const testing = ref<MarketProviderId>();
const { syncing, refreshPortfolio } = useMarketSync(refreshActivity);
const busy = computed(() => loading.value || !!saving.value || !!testing.value || !!syncing.value);
const activityError = ref(false);
const saveError = ref<MessageKey>();
const results = ref<Partial<Record<MarketProviderId, MarketTestResult>>>({});
const provider = ref<GlobalProvider>('off');
const key = ref('');
const replacing = ref(false);
const authorized = ref(false);
const selectedKey = computed(() => keyProvider(provider.value));
const savedKey = computed(() => !!selectedKey.value && !!saved.value?.keys[selectedKey.value]);
const invalidKey = computed(() => !!key.value && !/^[!-~]{1,256}$/.test(key.value.trim()));
const chinaSupported = computed(() => auth.family?.currency === 'CNY');
const needsAuthorization = computed(() => provider.value === 'yahoo' && saved.value?.globalProvider !== 'yahoo');
const ready = computed(() => {
  if (invalidKey.value || (needsAuthorization.value && !authorized.value)) return false;
  if (provider.value === 'custom' && !saved.value?.customAvailable) return false;
  if (selectedKey.value && (replacing.value || (!savedKey.value && provider.value !== 'custom'))) {
    return !!key.value.trim();
  }
  return true;
});
const changed = computed(() => provider.value !== saved.value?.globalProvider || !!key.value.trim());

const options = computed(() => [
  { value: 'off', label: t('market.provider.off') },
  { value: 'yahoo', label: `${t('market.provider.yahoo')} · ${t('market.noKey')}` },
  { value: 'twelve', label: `${t('market.provider.twelve')} · ${t('market.recommended')}` },
  { value: 'alpha', label: `${t('market.provider.alpha')} · USD`, disabled: auth.family?.currency !== 'USD' },
  { value: 'custom', label: t('market.provider.custom') },
]);

function clearGlobalResult() {
  if (provider.value !== 'off') delete results.value[provider.value];
}

function resetInput() {
  key.value = '';
  authorized.value = false;
  replacing.value = false;
  clearGlobalResult();
  saveError.value = undefined;
}
watch(provider, resetInput);
watch([key, replacing, authorized], clearGlobalResult);

async function load() {
  loading.value = true;
  saveError.value = undefined;
  try {
    saved.value = await fetchMarketSettings();
    activityError.value = false;
    provider.value = saved.value.globalProvider;
    resetInput();
    results.value = {};
  } catch {
    saveError.value = 'common.loadFailed';
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await load();
  if (route.hash === '#market-data') {
    requestAnimationFrame(() => document.getElementById('market-data')?.scrollIntoView());
  }
});

function errorLabel(error: unknown): MessageKey {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'market.error.conflict';
    if (error.status === 429) return 'market.error.quota';
    if (error.message === 'currency') return 'market.error.currency';
    if (error.message === 'invalid_key') return 'market.error.invalid_key';
    if (error.message === 'unavailable') return 'market.error.unavailable';
    if (error.message === 'authorization_required') return 'market.usage';
  }
  return 'common.saveFailed';
}

async function save(action: NonNullable<typeof saving.value>, data: MarketSettingsInput) {
  if (busy.value) return;
  saving.value = action;
  saveError.value = undefined;
  try {
    saved.value = await saveMarketSettings(data);
    activityError.value = false;
    if (action === 'global' || action === 'remove') {
      provider.value = saved.value.globalProvider;
      resetInput();
    }
    if (action === 'chinaEnabled' || action === 'chinaWealthEnabled') delete results.value[chinaSources[action]];
    if (action === 'goldEnabled') delete results.value.xaus;
    ui.showToast(t('market.saved'), 'success');
  } catch (error) {
    saveError.value = errorLabel(error);
  } finally {
    saving.value = undefined;
  }
}

function toggle(field: Toggle) {
  if (!saved.value) return;
  if ((field === 'chinaEnabled' || field === 'chinaWealthEnabled') &&
      !canToggleChinaSource(saved.value, field, chinaSupported.value)) return;
  void save(field, settingsChange(saved.value, { [field]: !saved.value[field] }));
}

function saveGlobal() {
  if (saved.value && changed.value && ready.value) {
    void save('global', globalChange(saved.value, provider.value, key.value, authorized.value));
  }
}

async function clearKey() {
  const target = selectedKey.value;
  if (!target || !saved.value || busy.value) return;
  const confirmed = await ui.confirm({
    title: t('market.removeTitle', { name: t(`market.provider.${target}`) }),
    message: t('market.removeMessage'),
    confirmLabel: t('market.remove'),
    danger: true,
  });
  if (confirmed) await save('remove', removeKey(saved.value, target));
}

// A quote refresh must not reset a draft or advance its optimistic lock.
async function refreshActivity() {
  if (!saved.value) return;
  try {
    const { quotas, lastSyncAt } = await fetchMarketSettings();
    saved.value.quotas = quotas;
    saved.value.lastSyncAt = lastSyncAt;
    activityError.value = false;
  } catch {
    activityError.value = true;
  }
}

function syncNow() {
  if (!saved.value || busy.value || changed.value || !hasMarketSource(saved.value)) return;
  return refreshPortfolio();
}

async function test(target: MarketProviderId) {
  if (busy.value || !saved.value) return;
  if (target === 'xaus' && !saved.value.goldEnabled) return;
  if (target === 'eastmoney' || target === 'chinawealth') {
    if (!chinaSupported.value || !hasChinaSource(saved.value, target)) return;
  }
  delete results.value[target];
  testing.value = target;
  try {
    results.value[target] = await testMarketProvider(testInput(target, key.value, authorized.value));
  } catch (error) {
    results.value[target] = { ok: false, error: error instanceof ApiError && error.status === 429 ? 'quota' : 'unavailable' };
  } finally {
    await refreshActivity();
    testing.value = undefined;
  }
}
</script>

<template>
  <el-card id="market-data" shadow="never" class="market-panel">
    <template #header>
      <h2 class="section-title row-wrap">
        <ChartNoAxesCombined :size="19" class="accent" />
        {{ t('market.title') }}
      </h2>
    </template>
    <span v-if="loading" class="field-hint" role="status">{{ t('common.loading') }}</span>
    <div v-if="saved" class="stack-md">
      <div class="markets">
        <ChinaMarketSettings
          :saved="saved"
          :supported="chinaSupported"
          :busy="busy"
          :saving="saving"
          :testing="testing"
          :results="results"
          @toggle="toggle"
          @test="test"
        />
        <section class="stack-sm" aria-labelledby="market-global">
          <div class="row-between row-wrap">
            <h3 id="market-global">
              <Earth :size="16" class="accent" />
              {{ t('market.global') }}
            </h3>
            <el-tag v-if="changed" type="warning" size="small">{{ t('market.unsaved') }}</el-tag>
          </div>
          <label for="global-source">{{ t('market.source') }}</label>
          <el-select id="global-source" v-model="provider" :disabled="busy" :aria-label="t('market.source')">
            <el-option
              v-for="option in options"
              :key="option.value"
              :label="option.label"
              :value="option.value"
              :disabled="option.disabled"
            />
          </el-select>
          <span v-if="provider === 'custom'" class="field-hint">
            {{ t(saved.customAvailable ? 'market.customHint' : 'market.customMissing') }}
          </span>
          <span v-else-if="provider === 'alpha'" class="field-hint">{{ t('market.alphaHint') }}</span>
          <div v-else-if="provider === 'yahoo'" class="stack-xs">
            <span class="field-hint">{{ t('market.usage') }}</span>
            <label v-if="needsAuthorization" class="consent">
              <input v-model="authorized" type="checkbox" :disabled="busy" />
              {{ t('market.yahooConsent') }}
            </label>
            <a href="https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html" target="_blank" rel="noopener noreferrer">
              {{ t('market.yahooTerms') }} ↗
            </a>
          </div>
          <span v-else class="field-hint">{{ t('market.globalHint') }}</span>

          <div v-if="selectedKey && (provider !== 'custom' || saved.customAvailable || savedKey)" class="stack-xs">
            <div v-if="savedKey && !replacing" class="row-wrap">
              <ShieldCheck :size="16" class="accent" />
              {{ t('market.savedKey') }}
              <el-button v-if="provider !== 'custom' || saved.customAvailable" link type="primary" :disabled="busy" @click="replacing = true">
                {{ t('market.replace') }}
              </el-button>
              <el-button link type="danger" :disabled="busy" :loading="saving === 'remove'" @click="clearKey">
                {{ t('market.remove') }}
              </el-button>
            </div>
            <template v-else>
              <div class="row-between row-wrap">
                <label for="market-key">{{ t(provider === 'custom' ? 'market.optionalKey' : 'market.key') }}</label>
                <el-button v-if="replacing" link :disabled="busy" @click="resetInput">{{ t('common.cancel') }}</el-button>
              </div>
              <el-input
                id="market-key"
                v-model="key"
                type="password"
                autocomplete="off"
                :disabled="busy"
                :placeholder="t('market.enterKey', { name: t(`market.provider.${provider}`) })"
                @keyup.enter="saveGlobal"
              />
              <span v-if="invalidKey" class="error" role="alert">{{ t('market.invalidFormat') }}</span>
            </template>
          </div>
          <MarketConnection
            v-if="provider !== 'off' && (provider !== 'custom' || saved.customAvailable)"
            :quota="saved.quotas[provider]"
            :disabled="busy || !ready"
            :testing="testing === provider"
            :result="results[provider]"
            @test="test(provider)"
          />
          <div v-if="changed" class="row-wrap save-actions">
            <el-button type="primary" :disabled="busy || !ready" :loading="saving === 'global'" @click="saveGlobal">
              {{ t('market.save') }}
            </el-button>
            <el-button :disabled="busy" @click="provider = saved.globalProvider; resetInput()">
              {{ t('common.cancel') }}
            </el-button>
          </div>
        </section>
      </div>
      <GoldMarketSettings
        :enabled="saved.goldEnabled"
        :quota="saved.quotas.xaus"
        :busy="busy"
        :saving="saving === 'goldEnabled'"
        :testing="testing === 'xaus'"
        :result="results.xaus"
        @toggle="toggle('goldEnabled')"
        @test="test('xaus')"
      />
      <MarketSyncSettings
        :saved="saved"
        :timezone="auth.family?.timezone"
        :busy="busy"
        :changed="changed"
        :saving="saving === 'autoSync'"
        :syncing="!!syncing"
        @toggle="toggle('autoSync')"
        @sync="syncNow"
      />
      <div v-if="activityError" class="row-wrap error" role="alert">
        {{ t('market.activityError') }}
        <el-button link type="primary" :disabled="busy" @click="refreshActivity">{{ t('common.refreshLatest') }}</el-button>
      </div>
      <div class="stack-xs field-hint">
        <span>{{ t('market.privacy') }}</span>
        <span v-if="hasMarketSource(saved) || provider !== 'off'">{{ t('market.testHint') }}</span>
      </div>
    </div>
    <div v-if="saveError" class="row-wrap error" role="alert">
      {{ t(saveError) }}
      <el-button link type="primary" :disabled="busy" @click="load">{{ t('common.refreshLatest') }}</el-button>
    </div>
  </el-card>
</template>

<style scoped>
.market-panel {
  container-type: inline-size;
  scroll-margin-top: calc(var(--topbar-height) + 1rem);
  overflow-wrap: anywhere;
}
h3 {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  min-height: 32px;
  font-size: 14px;
}
.accent, a { color: var(--color-accent); }
a { white-space: nowrap; }
.markets {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.2rem;
}
.markets section { min-width: 0; }
.markets section + section {
  border-top: 1px solid var(--color-border);
  padding-top: 1rem;
}
.consent {
  display: flex;
  gap: 0.45rem;
}
.consent input { margin: 0.2rem 0; align-self: flex-start; }
.error { color: var(--color-rose-deep); font-size: 13px; margin-top: 0.45rem; }
.el-button + .el-button { margin-left: 0; }
@container (max-width: 330px) {
  .save-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
}
@container (min-width: 740px) {
  .markets { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .markets section + section {
    border-top: 0;
    border-left: 1px solid var(--color-border);
    padding: 0 0 0 1.2rem;
  }
}
</style>
