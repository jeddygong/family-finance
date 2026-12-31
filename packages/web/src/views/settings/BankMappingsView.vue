<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ArrowLeft, Download, Trash2, Upload } from 'lucide-vue-next';
import { BANK_MAPPING_FILE_LIMIT, bankMappingFileSchema, type BankMapping, type BankMappingFile } from '@family-finance/shared';
import { deleteBankMapping, fetchInstitutions, importBankMappings, listBankMappings } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { institutionLabel } from '../../i18n/domain';
import { useUiStore } from '../../stores/ui';

const { t } = useI18n();
const ui = useUiStore();
const rows = ref<BankMapping[]>([]);
const busy = ref(false);
const failed = ref(false);
const search = ref('');
const input = ref<HTMLInputElement>();
const files = computed(() => Math.max(1, Math.ceil(rows.value.length / BANK_MAPPING_FILE_LIMIT)));
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  return rows.value.filter(row => [row.name, row.institutionName, institutionLabel(row.institutionName),
    row.salesCode, row.chinaWealthRegCode, row.symbol].some(s => s.toLowerCase().includes(term)));
});

async function load() {
  busy.value = true;
  failed.value = false;
  try {
    rows.value = (await listBankMappings()).items;
  } catch {
    failed.value = true;
  } finally {
    busy.value = false;
  }
}

function download(part: number) {
  const items = rows.value.slice((part - 1) * BANK_MAPPING_FILE_LIMIT, part * BANK_MAPPING_FILE_LIMIT)
    .map(({ institutionName, salesCode, chinaWealthRegCode, symbol, name }) =>
      ({ institutionName, salesCode, chinaWealthRegCode, symbol, name }));
  const file: BankMappingFile = { format: 'family-finance.bank-mappings.v1', items };
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
  link.download = files.value === 1 ? 'bank-mappings.json' : 'bank-mappings-' + part + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function upload() {
  const file = input.value?.files?.[0];
  if (!file || busy.value) return;
  input.value!.value = '';
  busy.value = true;
  try {
    let data: BankMappingFile;
    try {
      if (file.size > 1024 * 1024) throw new Error();
      data = bankMappingFileSchema.parse(JSON.parse((await file.text()).replace(/^\uFEFF/, '')));
    } catch {
      ui.showToast(t('mapping.invalid'), 'error');
      return;
    }
    const names = new Set((await fetchInstitutions()).items.map(i => i.name));
    const missing = data.items.find(item => !names.has(item.institutionName));
    if (missing) {
      ui.showToast(t('mapping.missing', { name: missing.institutionName }), 'error');
      return;
    }
    if (!await ui.confirm({
      title: t('mapping.import'), message: t('mapping.review', { count: data.items.length }),
      confirmLabel: t('mapping.import'),
    })) return;
    const result = await importBankMappings(data);
    ui.showToast(t('mapping.result', result), 'success');
    search.value = '';
    await load();
  } catch {
    ui.showToast(t('common.saveFailed'), 'error');
  } finally {
    busy.value = false;
  }
}

async function remove(row: BankMapping) {
  if (!await ui.confirm({
    title: t('mapping.delete'), danger: true, confirmLabel: t('common.delete'),
    message: t('mapping.removeHint', {
      bank: institutionLabel(row.institutionName), code: row.salesCode, share: row.symbol,
    }),
  })) return;
  busy.value = true;
  try {
    await deleteBankMapping(row.id);
    rows.value = rows.value.filter(item => item.id !== row.id);
  } catch {
    ui.showToast(t('common.deleteFailed'), 'error');
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>

<template>
  <section class="stack-lg mappings">
    <div class="row-wrap">
      <RouterLink to="/settings#market-data" class="btn btn-ghost"><ArrowLeft :size="16" />{{ t('market.title') }}</RouterLink>
    </div>
    <header class="page-header">
      <div>
        <h1 class="page-title">{{ t('mapping.title') }}</h1>
        <p class="page-subtitle">{{ t('mapping.body') }}</p>
      </div>
    </header>
    <div class="card stack-md" :aria-busy="busy">
      <div class="row-between toolbar">
        <el-input v-model="search" clearable :placeholder="t('mapping.find')" :aria-label="t('mapping.find')" />
        <div class="row-wrap">
          <input ref="input" type="file" hidden accept=".json,application/json" @change="upload" />
          <button class="btn btn-secondary" :disabled="busy" @click="input?.click()">
            <Upload :size="16" />{{ t('mapping.import') }}
          </button>
          <button v-for="part in files" :key="part" class="btn btn-secondary"
            :disabled="busy || failed || !rows.length" @click="download(part)">
            <Download :size="16" />{{ t('mapping.export') }}<span v-if="files > 1">{{ part }}/{{ files }}</span>
          </button>
        </div>
      </div>
      <span class="field-hint">{{ t('mapping.hint') }}</span>
      <div v-if="failed" class="row-wrap" role="alert">
        {{ t('common.loadFailed') }}
        <button class="btn btn-secondary" @click="load">{{ t('common.refreshLatest') }}</button>
      </div>
      <div v-else-if="!filtered.length" class="empty-state">
        {{ busy ? t('common.loading') : t(rows.length ? 'mapping.none' : 'mapping.empty') }}
      </div>
      <article v-for="row in filtered" v-else :key="row.id" class="item">
        <div class="stack-xs product">
          <strong>{{ row.name }}</strong>
          <span class="field-hint">{{ institutionLabel(row.institutionName) }}</span>
        </div>
        <div class="stack-xs">
          <span class="metric-label">{{ t('bankSales.code') }}</span>
          <span class="mono">{{ row.salesCode }}</span>
        </div>
        <div class="stack-xs">
          <span class="metric-label">{{ t('bankSales.registration') }}</span>
          <span class="mono">{{ row.chinaWealthRegCode }}</span>
        </div>
        <div class="stack-xs">
          <span class="metric-label">{{ t('mapping.share') }}</span>
          <span class="mono">{{ row.symbol }}</span>
        </div>
        <button class="btn btn-ghost remove" :aria-label="t('mapping.delete') + ' ' + row.salesCode + ' ' + row.symbol"
          :disabled="busy" @click="remove(row)"><Trash2 :size="16" /></button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.mappings { min-width: 0; overflow-wrap: anywhere; }
.toolbar { flex-wrap: wrap; }
.el-input { max-width: 22rem; }
.item {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(9rem, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  border-top: 1px solid var(--color-divider);
  padding-top: 1rem;
  gap: 1rem;
}
.mono { font-size: 13px; }
.remove { min-height: 42px; color: var(--color-rose); }
@media (max-width: 760px) {
  .item { grid-template-columns: 1fr; gap: 0.55rem; }
  .item > div:not(.product) { display: flex; flex-flow: row wrap; justify-content: space-between; align-items: center; }
  .product, .remove { grid-area: 1 / 1; }
  .product { padding-right: 3rem; }
  .remove { justify-self: end; }
  .toolbar .row-wrap { width: 100%; }
  .toolbar button { flex: auto; min-height: 42px; }
}
</style>
