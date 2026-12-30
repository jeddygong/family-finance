<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { addMonths, isIsoYearMonth } from '@family-finance/shared';
import { Bell, Calendar, ChevronLeft, ChevronRight, Plus, User } from 'lucide-vue-next';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { demoAwareLabel, monthLabel } from '../../i18n/domain';
import BrandLogo from '../common/BrandLogo.vue';
import LanguageToggle from '../common/LanguageToggle.vue';
import { useAuthStore } from '../../stores/auth';
import { useModalsStore } from '../../stores/modals';

const auth = useAuthStore();
const modals = useModalsStore();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const currentMonth = computed(() => auth.today.slice(0, 7));
const reportMonth = computed(() => {
  const month = route.query.month;
  return route.name === 'month' && isIsoYearMonth(month) && month <= currentMonth.value
    ? month : currentMonth.value;
});
function openReport(delta: number) {
  const month = addMonths(reportMonth.value, delta);
  void router.push({ name: 'month', query: { month, memberId: route.query.memberId } });
}

function showReminders() {
  const section = document.getElementById('reminders');
  if (section) section.scrollIntoView({ block: 'start' });
  else void router.push({ path: '/holdings', query: { memberId: route.query.memberId ?? route.query.owner } });
}
const displayNickname = computed(() => demoAwareLabel(auth.user?.nickname, ''));
const userInitial = computed(() => displayNickname.value.trim()?.[0]?.toUpperCase() ?? 'F');
</script>

<template>
  <header class="topbar">
    <div class="topbar-desktop">
      <div class="topbar-left">
        <div class="period-pill">
          <RouterLink to="/month" :title="t('nav.month')">
            <Calendar :size="15" :stroke-width="1.75" />
            <span>{{ monthLabel(reportMonth, auth.today) }}</span>
            <template v-if="reportMonth === currentMonth">
              <span class="period-divider">/</span>
              <span class="mono period-day">{{ auth.today }}</span>
            </template>
          </RouterLink>
          <button type="button" :aria-label="t('month.prevMonth')" :title="t('month.prevMonth')" @click="openReport(-1)">
            <ChevronLeft :size="14" />
          </button>
          <button type="button" :aria-label="t('month.nextMonth')" :title="t('month.nextMonth')"
            :disabled="reportMonth >= currentMonth" @click="openReport(1)">
            <ChevronRight :size="14" />
          </button>
        </div>
        <el-tag class="family-tag" effect="plain" round type="info">
          {{ demoAwareLabel(auth.family?.name, t('brand.defaultFamily')) }}
        </el-tag>
      </div>

      <div class="topbar-right">
        <LanguageToggle />

        <el-button type="primary" round @click="modals.openTransactionCreate()">
          <Plus :size="16" :stroke-width="2.2" class="btn-ico" />
          <span>{{ t('nav.quickAdd') }}</span>
        </el-button>

        <el-tooltip :content="t('nav.holdingsReminder')" placement="bottom">
          <button type="button" class="bell-btn" :aria-label="t('nav.holdingsReminder')" @click="showReminders">
            <Bell :size="18" :stroke-width="1.75" />
          </button>
        </el-tooltip>

        <RouterLink v-if="!isDemo" to="/settings" class="user-chip" :aria-label="t('nav.settings')" :title="displayNickname">
          <el-avatar :size="30" class="user-avatar">{{ userInitial }}</el-avatar>
          <span class="user-nickname">{{ displayNickname }}</span>
        </RouterLink>
      </div>
    </div>

    <!-- H5 Sticky Mobile Header -->
    <div class="topbar-mobile">
      <RouterLink to="/" class="mobile-brand">
        <BrandLogo :size="30" :alt="t('brand.name')" />
        <span class="mobile-brand-name">{{ t('brand.short') }}</span>
      </RouterLink>

      <div class="mobile-actions">
        <LanguageToggle />
        <button type="button" class="bell-btn" :aria-label="t('nav.holdingsReminder')" @click="showReminders">
          <Bell :size="19" :stroke-width="1.75" />
        </button>
        <RouterLink v-if="!isDemo" to="/settings" class="mobile-avatar" :aria-label="t('nav.settings')">
          <User :size="17" :stroke-width="2" />
        </RouterLink>
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 25;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--color-border);
}

.topbar-desktop {
  display: none;
}

.topbar-mobile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: var(--mobile-header-height);
  padding: 0 1rem;
}

.mobile-brand {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
}

.mobile-brand-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 16px;
  font-weight: 700;
  color: var(--color-ink);
}

.mobile-actions {
  display: inline-flex;
  flex-shrink: 0;
  white-space: nowrap;
  align-items: center;
  gap: 0.45rem;
}

@media (max-width: 400px) {
  .topbar-mobile { padding: 0 0.7rem; }
  .mobile-brand { gap: 0.4rem; }
  .mobile-brand-name { font-size: 14px; }
  .mobile-actions { gap: 0.25rem; }
  .mobile-actions :deep(.lang-toggle) { padding: 0 0.45rem; }
  .mobile-actions :deep(.lang-ico) { display: none; }
}

@media (max-width: 350px) {
  .mobile-brand-name { font-size: 13px; }
  .mobile-actions .bell-btn { width: 30px; }
}

.mobile-avatar {
  width: 32px;
  height: 32px;
  border-radius: 9999px;
  background: var(--color-ink);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.bell-btn {
  background: transparent;
  border: none;
  padding: 0;
  width: 34px;
  height: 34px;
  border-radius: 9999px;
  color: var(--color-ink-variant);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s ease;
}

.bell-btn:hover {
  background: var(--color-surface-low);
  color: var(--color-accent);
}

.btn-ico {
  margin-right: 4px;
}

@media (min-width: 1024px) {
  .topbar-mobile {
    display: none;
  }

  .topbar-desktop {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--topbar-height);
    padding: 0 1.75rem;
    gap: 1rem;
  }

  .topbar-left,
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .period-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.42rem 0.85rem;
    border-radius: var(--radius-pill);
    background: var(--color-surface-low);
    color: var(--color-ink);
    font-size: 13px;
    font-weight: 500;
  }

  .period-pill a,
  .period-pill button {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    white-space: nowrap;
  }

  .period-pill button {
    background: transparent;
    border: none;
    padding: 0.15rem;
  }

  .period-pill button:disabled {
    color: var(--color-placeholder);
    cursor: default;
  }

  .period-pill button:enabled:hover {
    color: var(--color-accent);
  }

  .family-tag :deep(.el-tag__content),
  .user-nickname {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    max-width: 10em;
  }

  .topbar-left, .family-tag { min-width: 0; }
  .topbar-right { flex-shrink: 0; }

  .period-pill:hover {
    background: var(--color-surface-container);
  }

  .period-divider {
    color: var(--color-placeholder);
  }

  .period-day {
    font-size: 12px;
    color: var(--color-muted);
  }

  .user-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.65rem 0.25rem 0.3rem;
    border-radius: var(--radius-pill);
  }

  .user-chip:hover {
    background: var(--color-surface-low);
  }

  .user-avatar {
    background: var(--color-ink);
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
  }

  .user-nickname {
    font-size: 13px;
    font-weight: 600;
    color: var(--color-ink);
  }
}
@media (min-width: 1024px) and (max-width: 1199px) {
  .family-tag { display: none; }
  .user-nickname { max-width: 5em; }
}
</style>
