<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, Check, Pencil, Plus, Trash2, X } from 'lucide-vue-next';
import { institutionNameSchema } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import {
  createInstitution,
  deleteInstitution,
  updateInstitution,
  type InstitutionItem,
} from '../../api/holdings';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { institutionLabel } from '../../i18n/domain';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const dict = useDictionaryStore();
const ui = useUiStore();
const { t } = useI18n();

const newName = ref('');
const submitting = ref(false);
const renaming = ref(false);
const errorSummary = ref('');

const editingId = ref<string | null>(null);
const editingName = ref('');

async function handleCreate() {
  errorSummary.value = '';
  const parsed = institutionNameSchema.safeParse(newName.value);
  if (!parsed.success) {
    errorSummary.value = parsed.error.issues[0]?.message ?? t('institutions.invalidName');
    return;
  }

  submitting.value = true;
  try {
    await createInstitution({ name: parsed.data });
    newName.value = '';
    await dict.loadInstitutions(true);
    ui.showToast(t('institutions.createdToast'), 'success');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('common.operationFailed');
  } finally {
    submitting.value = false;
  }
}

function startRename(item: InstitutionItem) {
  editingId.value = item.id;
  editingName.value = item.name;
  errorSummary.value = '';
}

async function confirmRename(item: InstitutionItem) {
  const parsed = institutionNameSchema.safeParse(editingName.value);
  if (!parsed.success) {
    errorSummary.value = parsed.error.issues[0]?.message ?? t('institutions.invalidName');
    return;
  }

  renaming.value = true;
  try {
    await updateInstitution(item.id, { name: parsed.data });
    editingId.value = null;
    await dict.loadInstitutions(true);
    ui.showToast(t('institutions.renamedToast'), 'success');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('common.operationFailed');
  } finally {
    renaming.value = false;
  }
}

async function handleDelete(item: InstitutionItem) {
  const confirmed = await ui.confirm({
    title: t('institutions.deleteTitle', { name: institutionLabel(item.name) }),
    message: t('institutions.deleteMsg'),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;

  try {
    await deleteInstitution(item.id);
    await dict.loadInstitutions(true);
    ui.showToast(t('institutions.deletedToast'), 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.deleteFailed'), 'error');
  }
}

onMounted(() => {
  void dict.loadInstitutions(true);
});
</script>

<template>
  <section class="stack-lg">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="router.push('/settings')">
          <ArrowLeft :size="16" :stroke-width="1.75" style="margin-right: 4px" />
          <span>{{ t('nav.settings') }}</span>
        </el-button>
        <div>
          <p class="eyebrow">{{ t('institutions.eyebrow') }}</p>
          <h1 class="page-title">{{ t('institutions.title') }}</h1>
        </div>
      </div>
    </header>

    <el-card shadow="never">
      <div class="stack-md">
        <h2 class="section-title">{{ t('institutions.addTitle') }}</h2>
        <FieldErrors :summary="errorSummary" />
        <form class="add-row" @submit.prevent="handleCreate">
          <el-input
            v-model="newName"
            :placeholder="t('institutions.namePlaceholder')"
            maxlength="12"
            show-word-limit
            clearable
          />
          <el-button type="primary" native-type="submit" :loading="submitting">
            <Plus :size="15" :stroke-width="2" style="margin-right: 4px" />
            <span>{{ t('common.add') }}</span>
          </el-button>
        </form>
      </div>
    </el-card>

    <el-card shadow="never">
      <template #header>
        <div class="row-between">
          <h2 class="section-title">{{ t('institutions.listTitle') }}</h2>
          <el-tag type="info" effect="plain" size="small" class="mono">
            {{ t('institutions.countUnit', { count: dict.institutions.length }) }}
          </el-tag>
        </div>
      </template>

      <el-table :data="dict.institutions" style="width: 100%">
        <el-table-column :label="t('institutions.colName')" min-width="180">
          <template #default="{ row }">
            <el-input
              v-if="editingId === row.id"
              v-model="editingName"
              maxlength="12"
              size="small"
              @keyup.enter="confirmRename(row as InstitutionItem)"
              @keyup.escape="editingId = null"
            />
            <strong v-else>{{ institutionLabel(row.name) }}</strong>
          </template>
        </el-table-column>

        <el-table-column :label="t('institutions.colAttr')" min-width="170">
          <template #default="{ row }">
            <div class="row-wrap">
              <el-tag v-if="row.isPreset" type="info" effect="plain" size="small">
                {{ t('common.preset') }}
              </el-tag>
              <el-tag v-else type="primary" effect="light" size="small">
                {{ t('common.custom') }}
              </el-tag>
              <el-tag v-if="row.inUse" type="warning" effect="plain" size="small">
                {{ t('institutions.inUseTag') }}
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <el-table-column :label="t('common.actions')" align="right" width="190">
          <template #default="{ row }">
            <div v-if="editingId === row.id" class="actions-cell">
              <el-button
                type="primary"
                size="small"
                :loading="renaming"
                @click="confirmRename(row as InstitutionItem)"
              >
                <Check :size="13" :stroke-width="2" style="margin-right: 4px" />
                <span>{{ t('common.save') }}</span>
              </el-button>
              <el-button size="small" text @click="editingId = null">
                <X :size="14" :stroke-width="1.75" />
              </el-button>
            </div>

            <div v-else class="actions-cell">
              <el-button size="small" plain @click="startRename(row as InstitutionItem)">
                <Pencil :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                <span>{{ t('institutions.rename') }}</span>
              </el-button>
              <el-tooltip
                :content="
                  row.inUse ? t('institutions.inUseTooltip') : t('institutions.deleteTooltip')
                "
                placement="top"
              >
                <span class="tooltip-wrap">
                  <el-button
                    type="danger"
                    plain
                    size="small"
                    :disabled="row.inUse"
                    @click="handleDelete(row as InstitutionItem)"
                  >
                    <Trash2 :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                    <span>{{ t('common.delete') }}</span>
                  </el-button>
                </span>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </section>
</template>

<style scoped>
.add-row {
  display: flex;
  gap: 0.6rem;
  width: 100%;
}

.actions-cell {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.45rem;
}

.tooltip-wrap {
  display: inline-flex;
}
</style>
