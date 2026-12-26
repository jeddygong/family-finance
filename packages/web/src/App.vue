<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import AppShell from './components/layout/AppShell.vue';
import UndoToast from './components/common/UndoToast.vue';
import HoldingCreateModal from './components/modals/HoldingCreateModal.vue';
import TransactionModal from './components/modals/TransactionModal.vue';

const route = useRoute();
const isAuthLayout = computed(() => route.meta.layout === 'auth');
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div v-if="isAuthLayout" class="auth-layout">
      <RouterView />
    </div>
    <AppShell v-else>
      <RouterView />
    </AppShell>

    <TransactionModal />
    <HoldingCreateModal />
    <UndoToast />
  </el-config-provider>
</template>

<style scoped>
.auth-layout {
  min-height: 100dvh;
  background: radial-gradient(circle at top center, #eff4ff 0%, var(--color-canvas) 55%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 1.5rem 1rem;
}
</style>
