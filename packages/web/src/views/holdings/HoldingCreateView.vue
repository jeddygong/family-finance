<script setup lang="ts">
import { useRouter } from 'vue-router';
import { ArrowLeft } from 'lucide-vue-next';
import HoldingCreateForm from '../../components/business/HoldingCreateForm.vue';
import { useI18n } from '../../i18n';

const router = useRouter();
const { t } = useI18n();

function handleSaved(id: string) {
  void router.replace(`/holdings/${id}`);
}
</script>

<template>
  <section class="create-shell stack-md">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="router.back()">
          <ArrowLeft :size="16" :stroke-width="1.75" style="margin-right: 4px" />
          {{ t('common.back') }}
        </el-button>
        <div>
          <p class="eyebrow">{{ t('holdingCreate.pageEyebrow') }}</p>
          <h1 class="page-title">{{ t('holdingCreate.pageTitle') }}</h1>
        </div>
      </div>
    </header>
    <el-card shadow="never">
      <HoldingCreateForm @saved="handleSaved" />
    </el-card>
  </section>
</template>

<style scoped>
.create-shell {
  max-width: 760px;
}
</style>
