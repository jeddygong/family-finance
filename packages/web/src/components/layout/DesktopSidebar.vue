<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  BarChart3,
  LayoutGrid,
  LogOut,
  ReceiptText,
  Settings,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';
import BrandLogo from '../common/BrandLogo.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const { t } = useI18n();

const activePath = computed(() => {
  const key = String(route.meta.navKey ?? 'overview');
  if (key === 'ledger') return '/ledger';
  if (key === 'accounts') return '/accounts';
  if (key === 'holdings') return '/holdings';
  if (key === 'month') return '/month';
  if (key === 'settings') return '/settings';
  return '/';
});

async function handleLogout() {
  await auth.logout();
  dict.reset();
  await router.replace('/login');
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar-top">
      <RouterLink to="/" class="brand">
        <BrandLogo :size="34" :alt="t('brand.name')" />
        <div class="brand-text">
          <span class="brand-title">{{ t('brand.short') }}</span>
          <span class="brand-family">
            {{ demoAwareLabel(auth.family?.name, t('brand.defaultFamily')) }}
          </span>
        </div>
      </RouterLink>

      <div class="nav-group">
        <span class="nav-group-label">{{ t('nav.core') }}</span>
        <el-menu router :default-active="activePath" class="sidebar-menu">
          <el-menu-item index="/">
            <LayoutGrid :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.overview') }}</span>
          </el-menu-item>
          <el-menu-item index="/ledger">
            <ReceiptText :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.ledger') }}</span>
          </el-menu-item>
          <el-menu-item index="/accounts">
            <Wallet :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.accounts') }}</span>
          </el-menu-item>
          <el-menu-item index="/holdings">
            <TrendingUp :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.holdings') }}</span>
          </el-menu-item>
          <el-menu-item index="/month">
            <BarChart3 :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.month') }}</span>
          </el-menu-item>
        </el-menu>
      </div>
    </div>

    <div class="sidebar-bottom">
      <div v-if="!isDemo" class="nav-group">
        <span class="nav-group-label">{{ t('nav.support') }}</span>
        <el-menu router :default-active="activePath" class="sidebar-menu">
          <el-menu-item index="/settings">
            <Settings :size="18" :stroke-width="1.75" class="menu-icon" />
            <span>{{ t('nav.settings') }}</span>
          </el-menu-item>
        </el-menu>
        <el-button text class="logout-btn" @click="handleLogout">
          <LogOut :size="17" :stroke-width="1.75" class="menu-icon" />
          <span>{{ t('nav.logout') }}</span>
        </el-button>
      </div>

      <div class="sidebar-status">
        <span class="status-text mono">{{ auth.family?.timezone ?? 'Asia/Shanghai' }}</span>
        <span class="status-dot" :title="t('common.serviceHealthy')" />
      </div>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  overflow-y: auto;
  flex-direction: column;
  justify-content: space-between;
  background: var(--color-surface);
  border-right: 1px solid var(--color-border);
  padding: 1.15rem 0.9rem 1rem;
}

.sidebar-top,
.sidebar-bottom {
  display: flex;
  flex-direction: column;
  gap: 1.15rem;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.25rem 0.45rem;
}

.brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.brand-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--color-ink);
  line-height: 20px;
}

.brand-family {
  font-size: 11px;
  color: var(--color-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.nav-group-label {
  padding: 0 0.75rem 0.25rem;
  font-size: 11px;
  font-weight: 500;
  color: var(--color-placeholder);
}

.menu-icon {
  margin-right: 10px;
  flex-shrink: 0;
}

.logout-btn {
  justify-content: flex-start;
  width: 100%;
  height: 40px;
  padding: 0 20px;
  border-radius: 10px;
  color: var(--color-muted);
}

.sidebar-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.65rem 0.65rem 0.1rem;
  border-top: 1px solid var(--color-divider);
}

.status-text {
  font-size: 11px;
  color: var(--color-muted);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background: var(--color-emerald);
}
</style>
