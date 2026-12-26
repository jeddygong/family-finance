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
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const dict = useDictionaryStore();
const ui = useUiStore();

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
    ui.showToast('分类已新增', 'success');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : '新增分类失败';
  } finally {
    submitting.value = false;
  }
}

async function handleToggleDisabled(cat: CategoryItem) {
  togglingId.value = cat.id;
  try {
    await setCategoryDisabled(cat.id, !cat.disabled);
    await dict.loadCategories(true);
    ui.showToast(cat.disabled ? '分类已重新启用' : '分类已停用', 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : '操作失败', 'error');
  } finally {
    togglingId.value = null;
  }
}

async function handleDelete(cat: CategoryItem) {
  const confirmed = await ui.confirm({
    title: `删除分类「${cat.name}」？`,
    message: '该分类未被任何记账记录引用，删除后无法恢复。',
    confirmLabel: '删除',
    danger: true,
  });
  if (!confirmed) return;
  try {
    await deleteCustomCategory(cat.id);
    await dict.loadCategories(true);
    ui.showToast('分类已删除', 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : '删除失败', 'error');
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
          <span>设置</span>
        </el-button>
        <div>
          <p class="eyebrow">CATEGORIES</p>
          <h1 class="page-title">收支分类管理</h1>
        </div>
      </div>
    </header>

    <el-card shadow="never">
      <el-tabs v-model="activeTab" @tab-change="handleTabChange">
        <el-tab-pane label="支出分类" name="expense" />
        <el-tab-pane label="收入分类" name="income" />
      </el-tabs>

      <div class="stack-md">
        <div class="stack-sm">
          <h2 class="section-title">
            新增自定义{{ activeTab === 'expense' ? '支出' : '收入' }}分类
          </h2>
          <FieldErrors :summary="errorSummary" />
          <form class="add-row" @submit.prevent="handleCreate">
            <el-input
              v-model="form.name"
              placeholder="输入 1–8 字分类名称（如：宠物、育儿）"
              maxlength="8"
              show-word-limit
              clearable
            />
            <el-button type="primary" native-type="submit" :loading="submitting">
              <Plus :size="15" :stroke-width="2" style="margin-right: 4px" />
              <span>添加</span>
            </el-button>
          </form>
        </div>

        <el-table :data="filteredCategories" style="width: 100%">
          <el-table-column label="分类名称" min-width="140">
            <template #default="{ row }">
              <strong :class="{ 'muted-name': row.disabled }">{{ row.name }}</strong>
            </template>
          </el-table-column>

          <el-table-column label="属性与状态" min-width="190">
            <template #default="{ row }">
              <div class="row-wrap">
                <el-tag v-if="row.isPreset" type="info" effect="plain" size="small">预置</el-tag>
                <el-tag v-else type="primary" effect="light" size="small">自定义</el-tag>
                <el-tag v-if="row.disabled" type="warning" effect="light" size="small">已停用</el-tag>
                <el-tag v-if="row.isUsed" type="info" effect="plain" size="small">已有记账记录</el-tag>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="操作" align="right" width="170">
            <template #default="{ row }">
              <div v-if="!row.isPreset" class="actions-cell">
                <el-switch
                  :model-value="!row.disabled"
                  :loading="togglingId === row.id"
                  inline-prompt
                  active-text="启"
                  inactive-text="停"
                  @change="() => handleToggleDisabled(row as CategoryItem)"
                />
                <el-tooltip
                  :content="row.isUsed ? '已有记账记录，请改用停用' : '删除未使用的分类'"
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
                      <span>删除</span>
                    </el-button>
                  </span>
                </el-tooltip>
              </div>
              <span v-else class="field-hint">系统预置</span>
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
