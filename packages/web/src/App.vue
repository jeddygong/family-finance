<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import AppShell from './components/layout/AppShell.vue';
import UndoToast from './components/common/UndoToast.vue';
import HoldingCreateModal from './components/modals/HoldingCreateModal.vue';
import TransactionModal from './components/modals/TransactionModal.vue';
import { useAuthStore } from './stores/auth';

const route = useRoute();
const auth = useAuthStore();

const isAuthLayout = computed(() => route.meta.layout === 'auth');
const canRenderAppShell = computed(
  () => auth.bootstrapped && auth.isAuthenticated && !isAuthLayout.value,
);
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div v-if="isAuthLayout" class="auth-layout">
      <div class="auth-backdrop-pattern" aria-hidden="true" />
      <div class="auth-content">
        <RouterView />
      </div>
    </div>

    <AppShell v-else-if="canRenderAppShell">
      <RouterView />
    </AppShell>

    <div v-else class="boot-screen" aria-busy="true" aria-label="加载中" />

    <template v-if="canRenderAppShell">
      <TransactionModal />
      <HoldingCreateModal />
      <UndoToast />
    </template>
  </el-config-provider>
</template>

<style scoped>
.auth-layout {
  position: relative;
  min-height: 100dvh;
  overflow: hidden;
  background:
    radial-gradient(ellipse 80% 58% at 14% 12%, rgba(0, 81, 213, 0.16) 0%, transparent 60%),
    radial-gradient(ellipse 70% 55% at 88% 86%, rgba(11, 28, 48, 0.14) 0%, transparent 58%),
    linear-gradient(145deg, #e6eefc 0%, #eff4ff 48%, #dce7fe 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem 1rem;
}

.auth-backdrop-pattern {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: radial-gradient(rgba(11, 28, 48, 0.065) 1px, transparent 1px);
  background-size: 24px 24px;
  mask-image: radial-gradient(circle at center, rgba(0, 0, 0, 0.7) 20%, transparent 80%);
}

.auth-content {
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.auth-layout :deep(.el-card) {
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  border-color: rgba(180, 197, 255, 0.65) !important;
  box-shadow:
    0 20px 50px -12px rgba(11, 28, 48, 0.14),
    0 4px 16px -4px rgba(0, 81, 213, 0.08) !important;
}

.boot-screen {
  min-height: 100dvh;
  background: var(--color-canvas);
}
</style>
