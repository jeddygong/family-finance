<script setup lang="ts">
import BottomTabBar from './BottomTabBar.vue';
import DesktopSidebar from './DesktopSidebar.vue';
import TopHeader from './TopHeader.vue';
</script>

<template>
  <div class="app-shell">
    <DesktopSidebar class="shell-sidebar" />
    <div class="shell-body">
      <TopHeader />
      <main class="shell-main">
        <div class="shell-container">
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
    max-width: 1200px;
  }

  .shell-tabbar {
    display: none;
  }
}
</style>
