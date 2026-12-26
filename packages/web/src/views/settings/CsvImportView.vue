<script setup lang="ts">
import { ref } from 'vue';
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
import { useDictionaryStore } from '../../stores/dictionary';

const router = useRouter();
const dict = useDictionaryStore();

const mode = ref<'file' | 'text'>('file');
const modeOptions = [
  { label: '上传文件', value: 'file' },
  { label: '粘贴文本', value: 'text' },
];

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
    errorSummary.value = 'CSV 文件不能超过 5MB';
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
    errorSummary.value = '请先选择要导入的 CSV 文件';
    return;
  }
  if (mode.value === 'text' && !pastedCsv.value.trim()) {
    errorSummary.value = '请先粘贴 CSV 内容';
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
      errorSummary.value = '导入失败，请稍后重试';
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
          <span>设置</span>
        </el-button>
        <div>
          <p class="eyebrow">CSV MIGRATION</p>
          <h1 class="page-title">导入 CSV 旧账</h1>
        </div>
      </div>

      <el-segmented v-model="mode" :options="modeOptions" />
    </header>

    <el-card shadow="never">
      <div class="stack-md">
        <el-alert type="info" title="导入说明" :closable="false" show-icon>
          <template #default>
            支持 UTF-8（有/无 BOM），兼容 v1 7 列（日期,时间,类型,分类,金额,备注,记录编号）和家庭版 8 列（含「记账人」）。按记录编号自动去重，单文件上限 5MB；若任一行有误将整批回滚并列出前 20 条错误。
          </template>
        </el-alert>

        <el-alert v-if="result" type="success" :closable="false" show-icon>
          <template #title>
            已导入 <strong class="mono">{{ result.importedCount }}</strong> 笔，跳过重复
            <strong class="mono">{{ result.skippedDuplicateCount }}</strong> 笔。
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
                将 CSV 文件拖拽到此处，或 <em>点击选择文件</em>
              </div>
            </div>
            <template #tip>
              <div class="el-upload__tip">
                仅支持 .csv 文件，单文件大小不超过 5MB
                <span v-if="selectedFile" class="mono">
                  （已选：{{ selectedFile.name }} · {{ (selectedFile.size / 1024).toFixed(1) }} KB）
                </span>
              </div>
            </template>
          </el-upload>
        </div>

        <el-form v-else label-position="top">
          <el-form-item label="粘贴 CSV 文本">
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
            <span>{{ importing ? '校验并导入中…' : '开始导入' }}</span>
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
