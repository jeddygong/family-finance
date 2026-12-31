<script setup lang="ts">
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import BottomTabBar from './BottomTabBar.vue';
import DesktopSidebar from './DesktopSidebar.vue';
import TopHeader from './TopHeader.vue';

const { t } = useI18n();
</script>

<template>
  <div class="app-shell">
    <DesktopSidebar class="shell-sidebar" />
    <div class="shell-body">
      <TopHeader />
      <main class="shell-main">
        <div class="shell-container">
          <el-alert
            v-if="isDemo"
            class="demo-notice"
            :title="t('demo.title')"
            :description="t('demo.description')"
            type="info"
            :closable="false"
            show-icon
          />
          <slot />
        </div>
      </main>
    </div>
    <BottomTabBar class="shell-tabbar" />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100dvh;
  background: var(--color-canvas);
  display: flex;
  flex-direction: column;
}

.shell-sidebar {
  display: none;
}

.shell-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.shell-main {
  flex: 1;
  width: 100%;
  padding: 1rem 1rem calc(var(--tabbar-height) + var(--safe-bottom) + 1.5rem);
}

.shell-container {
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
}

.demo-notice {
  margin-bottom: 1rem;
}

@media (min-width: 1024px) {
  .app-shell {
    flex-direction: row;
  }

  .shell-sidebar {
    display: flex;
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: var(--sidebar-width);
    z-index: 30;
  }

  .shell-body {
    margin-left: var(--sidebar-width);
  }

  .shell-main {
    padding: 1.5rem 1.75rem 2.5rem;
  }

  .shell-container {
    max-width: 1400px;
  }

  .shell-tabbar {
    display: none;
  }
}
</style>
