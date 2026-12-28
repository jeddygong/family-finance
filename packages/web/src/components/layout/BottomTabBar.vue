<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { BarChart3, LayoutGrid, Plus, ReceiptText, TrendingUp } from 'lucide-vue-next';
import { useI18n } from '../../i18n';
import { useModalsStore } from '../../stores/modals';

const route = useRoute();
const modals = useModalsStore();
const { t } = useI18n();
const activeKey = computed(() => String(route.meta.navKey ?? 'overview'));
</script>

<template>
  <nav class="tabbar" :aria-label="t('nav.bottomNav')">
    <RouterLink to="/" class="tab-item" :class="{ active: activeKey === 'overview' }">
      <LayoutGrid :size="20" :stroke-width="1.75" />
      <span>{{ t('nav.overview') }}</span>
    </RouterLink>

    <RouterLink to="/ledger" class="tab-item" :class="{ active: activeKey === 'ledger' }">
      <ReceiptText :size="20" :stroke-width="1.75" />
      <span>{{ t('nav.ledgerShort') }}</span>
    </RouterLink>

    <button
      type="button"
      class="tab-add"
      :aria-label="t('nav.quickAdd')"
      @click="modals.openTransactionCreate()"
    >
      <Plus :size="22" :stroke-width="2.4" />
    </button>

    <RouterLink to="/holdings" class="tab-item" :class="{ active: activeKey === 'holdings' }">
      <TrendingUp :size="20" :stroke-width="1.75" />
      <span>{{ t('nav.holdings') }}</span>
    </RouterLink>

    <RouterLink to="/month" class="tab-item" :class="{ active: activeKey === 'month' }">
      <BarChart3 :size="20" :stroke-width="1.75" />
      <span>{{ t('nav.monthShort') }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  height: calc(var(--tabbar-height) + var(--safe-bottom));
  padding: 0 0.4rem var(--safe-bottom);
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  border-top: 1px solid var(--color-border);
}

.tab-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  color: var(--color-muted);
  font-size: 11px;
  font-weight: 500;
  padding: 0.35rem 0;
}

.tab-item.active {
  color: var(--color-accent);
  font-weight: 600;
}

.tab-add {
  border: none;
  justify-self: center;
  width: 46px;
  height: 46px;
  margin-top: -10px;
  border-radius: 9999px;
  background: var(--color-ink);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 18px rgba(11, 28, 48, 0.28);
}
</style>
