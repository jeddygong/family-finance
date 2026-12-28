<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  genFileId,
  type UploadFile,
  type UploadInstance,
  type UploadProps,
  type UploadRawFile,
} from 'element-plus';
import { ArrowLeft, FileSpreadsheet, Upload } from 'lucide-vue-next';
import type { FieldError } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import {
  MAX_CSV_UPLOAD_BYTES,
  importCsvFile,
  importCsvText,
  type CsvImportResult,
} from '../../api/csv';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { useDictionaryStore } from '../../stores/dictionary';

const router = useRouter();
const dict = useDictionaryStore();
const { t } = useI18n();

const mode = ref<'file' | 'text'>('file');
const modeOptions = computed(() => [
  { label: t('csv.modeFile'), value: 'file' },
  { label: t('csv.modeText'), value: 'text' },
]);

const uploadRef = ref<UploadInstance>();
const selectedFile = ref<File | null>(null);
const pastedCsv = ref('');
const importing = ref(false);
const errorSummary = ref('');
const rowErrors = ref<FieldError[]>([]);
const result = ref<CsvImportResult | null>(null);

const handleUploadChange: UploadProps['onChange'] = (uploadFile: UploadFile) => {
  errorSummary.value = '';
  rowErrors.value = [];
  result.value = null;
  const raw = uploadFile.raw ?? null;
  if (raw && raw.size > MAX_CSV_UPLOAD_BYTES) {
    errorSummary.value = t('csv.fileTooLarge');
    selectedFile.value = null;
    uploadRef.value?.clearFiles();
    return;
  }
  selectedFile.value = raw;
};

const handleUploadRemove: UploadProps['onRemove'] = () => {
  selectedFile.value = null;
};

const handleUploadExceed: UploadProps['onExceed'] = (files) => {
  uploadRef.value?.clearFiles();
  const file = files[0] as UploadRawFile | undefined;
  if (file) {
    file.uid = genFileId();
    uploadRef.value?.handleStart(file);
  }
};

async function handleImport() {
  errorSummary.value = '';
  rowErrors.value = [];
  result.value = null;

  if (mode.value === 'file' && !selectedFile.value) {
    errorSummary.value = t('csv.selectFileFirst');
    return;
  }
  if (mode.value === 'text' && !pastedCsv.value.trim()) {
    errorSummary.value = t('csv.pasteFirst');
    return;
  }

  importing.value = true;
  try {
    const res =
      mode.value === 'file' && selectedFile.value
        ? await importCsvFile(selectedFile.value)
        : await importCsvText(pastedCsv.value);
    result.value = res;
    await dict.loadCategories(true);
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.message;
      rowErrors.value = error.fieldErrors;
    } else {
      errorSummary.value = t('csv.importFailed');
    }
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <section class="import-shell stack-lg">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="router.push('/settings')">
          <ArrowLeft :size="16" :stroke-width="1.75" style="margin-right: 4px" />
          <span>{{ t('nav.settings') }}</span>
        </el-button>
        <div>
          <p class="eyebrow">{{ t('csv.eyebrow') }}</p>
          <h1 class="page-title">{{ t('csv.title') }}</h1>
        </div>
      </div>

      <el-segmented v-model="mode" :options="modeOptions" />
    </header>

    <el-card shadow="never">
      <div class="stack-md">
        <el-alert type="info" :title="t('csv.guideTitle')" :closable="false" show-icon>
          <template #default>
            {{ t('csv.guideDesc') }}
          </template>
        </el-alert>

        <el-alert v-if="result" type="success" :closable="false" show-icon>
          <template #title>
            {{
              t('csv.resultSummary', {
                imported: result.importedCount,
                skipped: result.skippedDuplicateCount,
              })
            }}
          </template>
        </el-alert>

        <FieldErrors :summary="errorSummary" :errors="rowErrors" />

        <div v-if="mode === 'file'" class="stack-sm">
          <el-upload
            ref="uploadRef"
            drag
            :auto-upload="false"
            :limit="1"
            accept=".csv,text/csv"
            :on-change="handleUploadChange"
            :on-remove="handleUploadRemove"
            :on-exceed="handleUploadExceed"
          >
            <div class="upload-inner">
              <FileSpreadsheet :size="30" :stroke-width="1.5" class="upload-icon" />
              <div class="el-upload__text">
                {{ t('csv.dropText') }}<em>{{ t('csv.dropClick') }}</em>
              </div>
            </div>
            <template #tip>
              <div class="el-upload__tip">
                {{ t('csv.tip') }}
                <span v-if="selectedFile" class="mono">
                  {{
                    t('csv.selectedFile', {
                      name: selectedFile.name,
                      size: (selectedFile.size / 1024).toFixed(1),
                    })
                  }}
                </span>
              </div>
            </template>
          </el-upload>
        </div>

        <el-form v-else label-position="top">
          <el-form-item :label="t('csv.pasteLabel')">
            <el-input
              v-model="pastedCsv"
              type="textarea"
              :rows="8"
              class="mono"
              placeholder="日期,时间,类型,分类,金额,备注,记录编号&#10;2026-05-01,09:00:00,支出,餐饮,28.00,早饭,rec-001"
            />
          </el-form-item>
        </el-form>

        <div>
          <el-button type="primary" :loading="importing" @click="handleImport">
            <Upload :size="15" :stroke-width="1.75" style="margin-right: 6px" />
            <span>{{ importing ? t('csv.importing') : t('csv.startImport') }}</span>
          </el-button>
        </div>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.import-shell {
  max-width: 780px;
}

.upload-inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem 0;
}

.upload-icon {
  color: var(--color-accent);
}
</style>
