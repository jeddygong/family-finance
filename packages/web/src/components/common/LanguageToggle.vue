<script setup lang="ts">
import { Languages } from 'lucide-vue-next';
import { useI18n } from '../../i18n';

const { locale, t, toggleLocale } = useI18n();
</script>

<template>
  <button
    type="button"
    class="lang-toggle"
    :aria-label="t('common.switchLanguage')"
    :title="t('common.switchLanguage')"
    @click="toggleLocale"
  >
    <Languages :size="15" :stroke-width="1.8" class="lang-ico" />
    <span class="lang-opt" :class="{ active: locale === 'en' }">EN</span>
    <span class="lang-sep">/</span>
    <span class="lang-opt" :class="{ active: locale === 'zh-CN' }">中文</span>
  </button>
</template>

<style scoped>
.lang-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  height: 32px;
  padding: 0 0.65rem;
  border-radius: 9999px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface);
  color: var(--color-muted);
  font-size: 12px;
  font-weight: 500;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    color 0.15s ease;
}

.lang-toggle:hover {
  border-color: var(--color-accent-bright);
  background: var(--color-surface-low);
  color: var(--color-ink);
}

.lang-ico {
  color: var(--color-accent);
  flex-shrink: 0;
}

.lang-opt {
  color: var(--color-muted);
  line-height: 1;
}

.lang-opt.active {
  color: var(--color-ink);
  font-weight: 700;
}

.lang-sep {
  color: var(--color-placeholder);
  font-size: 11px;
}
</style>
