<script setup lang="ts">
import { computed, watchEffect } from 'vue';
import { DEFAULT_GAIN_COLOR } from '@family-finance/shared';
import { useRoute } from 'vue-router';
import AppShell from './components/layout/AppShell.vue';
import LanguageToggle from './components/common/LanguageToggle.vue';
import UndoToast from './components/common/UndoToast.vue';
import HoldingCreateModal from './components/modals/HoldingCreateModal.vue';
import TransactionModal from './components/modals/TransactionModal.vue';
import { useI18n } from './i18n';
import { useAuthStore } from './stores/auth';

const route = useRoute();
const auth = useAuthStore();
const { elLocale, t } = useI18n();

watchEffect(() => {
  document.documentElement.dataset.gainColor = auth.preferences?.gainColor ?? DEFAULT_GAIN_COLOR;
});

const isAuthLayout = computed(() => route.meta.layout === 'auth');
const canRenderAppShell = computed(
  () => auth.bootstrapped && auth.isAuthenticated && !isAuthLayout.value,
);
</script>

<template>
  <el-config-provider :locale="elLocale">
    <div v-if="isAuthLayout" class="auth-layout">
      <div class="auth-backdrop-pattern" aria-hidden="true" />
      <div class="auth-lang-bar">
        <LanguageToggle />
      </div>
      <div class="auth-content">
        <RouterView />
      </div>
    </div>

    <AppShell v-else-if="canRenderAppShell">
      <RouterView :key="route.name === 'holding-detail' ? route.path : undefined" />
    </AppShell>

    <div v-else class="boot-screen" aria-busy="true" :aria-label="t('common.loading')" />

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
    radial-gradient(ellipse 75% 58% at 12% 10%, rgba(49, 107, 243, 0.16) 0%, transparent 62%),
    radial-gradient(ellipse 68% 54% at 88% 90%, rgba(0, 81, 213, 0.14) 0%, transparent 60%),
    radial-gradient(ellipse 52% 45% at 85% 12%, rgba(167, 214, 255, 0.35) 0%, transparent 58%),
    linear-gradient(145deg, #eef4ff 0%, #e1ecff 50%, #d4e4fe 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 2rem 1rem;
}

.auth-lang-bar {
  position: fixed;
  top: 1.15rem;
  right: 1.25rem;
  z-index: 10;
}

.auth-backdrop-pattern {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(rgba(0, 81, 213, 0.045) 1px, transparent 1px),
    linear-gradient(90deg, rgba(0, 81, 213, 0.045) 1px, transparent 1px);
  background-size: 40px 40px;
  mask-image: radial-gradient(circle at center, rgba(0, 0, 0, 0.65) 18%, transparent 76%);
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
  backdrop-filter: blur(14px);
  border-color: rgba(180, 197, 255, 0.55) !important;
  box-shadow:
    0 20px 48px -14px rgba(11, 28, 48, 0.12),
    0 4px 16px -4px rgba(0, 81, 213, 0.07) !important;
}

.boot-screen {
  min-height: 100dvh;
  background: var(--color-canvas);
}
</style>
