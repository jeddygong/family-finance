<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, Plus, Trash2 } from 'lucide-vue-next';
import { validateCategoryName, type TransactionType } from '@family-finance/shared';
import {
  createCustomCategory,
  deleteCustomCategory,
  setCategoryDisabled,
  type CategoryItem,
} from '../../api/categories';
import { ApiError } from '../../api/client';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { categoryLabel } from '../../i18n/domain';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const dict = useDictionaryStore();
const ui = useUiStore();
const { t } = useI18n();

const activeTab = ref<TransactionType>('expense');
const form = reactive({ name: '' });
const submitting = ref(false);
const togglingId = ref<string | null>(null);
const errorSummary = ref('');

const filteredCategories = computed(() =>
  dict.categories
    .filter((item) => item.type === activeTab.value)
    .slice()
    .sort((a, b) => a.sort - b.sort),
);

function handleTabChange() {
  errorSummary.value = '';
}

async function handleCreate() {
  errorSummary.value = '';
  const localErr = validateCategoryName(form.name, activeTab.value, dict.categories);
  if (localErr) {
    errorSummary.value = localErr;
    return;
  }

  submitting.value = true;
  try {
    await createCustomCategory({
      type: activeTab.value,
      name: form.name.trim(),
    });
    form.name = '';
    await dict.loadCategories(true);
    ui.showToast(t('categories.createdToast'), 'success');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('common.operationFailed');
  } finally {
    submitting.value = false;
  }
}

async function handleToggleDisabled(cat: CategoryItem) {
  togglingId.value = cat.id;
  try {
    await setCategoryDisabled(cat.id, !cat.disabled);
    await dict.loadCategories(true);
    ui.showToast(
      cat.disabled ? t('categories.enabledToast') : t('categories.disabledToast'),
      'success',
    );
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  } finally {
    togglingId.value = null;
  }
}

async function handleDelete(cat: CategoryItem) {
  const confirmed = await ui.confirm({
    title: t('categories.deleteTitle', { name: categoryLabel(cat.name) }),
    message: t('categories.deleteMsg'),
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!confirmed) return;
  try {
    await deleteCustomCategory(cat.id);
    await dict.loadCategories(true);
    ui.showToast(t('categories.deletedToast'), 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.deleteFailed'), 'error');
  }
}

onMounted(() => {
  void dict.loadCategories(true);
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
          <p class="eyebrow">{{ t('categories.eyebrow') }}</p>
          <h1 class="page-title">{{ t('categories.title') }}</h1>
        </div>
      </div>
    </header>

    <el-card shadow="never">
      <el-tabs v-model="activeTab" @tab-change="handleTabChange">
        <el-tab-pane :label="t('categories.expenseTab')" name="expense" />
        <el-tab-pane :label="t('categories.incomeTab')" name="income" />
      </el-tabs>

      <div class="stack-md">
        <div class="stack-sm">
          <h2 class="section-title">
            {{
              activeTab === 'expense'
                ? t('categories.addExpenseTitle')
                : t('categories.addIncomeTitle')
            }}
          </h2>
          <FieldErrors :summary="errorSummary" />
          <form class="add-row" @submit.prevent="handleCreate">
            <el-input
              v-model="form.name"
              :placeholder="t('categories.namePlaceholder')"
              maxlength="8"
              show-word-limit
              clearable
            />
            <el-button type="primary" native-type="submit" :loading="submitting">
              <Plus :size="15" :stroke-width="2" style="margin-right: 4px" />
              <span>{{ t('common.add') }}</span>
            </el-button>
          </form>
        </div>

        <el-table :data="filteredCategories" style="width: 100%">
          <el-table-column :label="t('categories.colName')" min-width="140">
            <template #default="{ row }">
              <strong :class="{ 'muted-name': row.disabled }">{{ categoryLabel(row.name) }}</strong>
            </template>
          </el-table-column>

          <el-table-column :label="t('categories.colAttr')" min-width="190">
            <template #default="{ row }">
              <div class="row-wrap">
                <el-tag v-if="row.isPreset" type="info" effect="plain" size="small">
                  {{ t('common.preset') }}
                </el-tag>
                <el-tag v-else type="primary" effect="light" size="small">
                  {{ t('common.custom') }}
                </el-tag>
                <el-tag v-if="row.disabled" type="warning" effect="light" size="small">
                  {{ t('common.disabled') }}
                </el-tag>
                <el-tag v-if="row.isUsed" type="info" effect="plain" size="small">
                  {{ t('categories.usedTag') }}
                </el-tag>
              </div>
            </template>
          </el-table-column>

          <el-table-column :label="t('common.actions')" align="right" width="180">
            <template #default="{ row }">
              <div v-if="!row.isPreset" class="actions-cell">
                <el-switch
                  :model-value="!row.disabled"
                  :loading="togglingId === row.id"
                  inline-prompt
                  :active-text="t('categories.switchOn')"
                  :inactive-text="t('categories.switchOff')"
                  @change="() => handleToggleDisabled(row as CategoryItem)"
                />
                <el-tooltip
                  :content="
                    row.isUsed ? t('categories.usedTooltip') : t('categories.deleteTooltip')
                  "
                  placement="top"
                >
                  <span class="tooltip-wrap">
                    <el-button
                      type="danger"
                      plain
                      size="small"
                      :disabled="row.isUsed"
                      @click="handleDelete(row as CategoryItem)"
                    >
                      <Trash2 :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                      <span>{{ t('common.delete') }}</span>
                    </el-button>
                  </span>
                </el-tooltip>
              </div>
              <span v-else class="field-hint">{{ t('common.systemPreset') }}</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </el-card>
  </section>
</template>

<style scoped>
.add-row {
  display: flex;
  gap: 0.6rem;
}

.actions-cell {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.65rem;
}

.tooltip-wrap {
  display: inline-flex;
}

.muted-name {
  color: var(--color-muted);
  text-decoration: line-through;
}
</style>
