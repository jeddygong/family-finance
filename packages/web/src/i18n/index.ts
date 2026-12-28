import { computed, ref } from 'vue';
import { DEFAULT_CURRENCY } from '@family-finance/shared';
import { useAuthStore } from '../stores/auth';
import elEn from 'element-plus/es/locale/lang/en';
import elZhCn from 'element-plus/es/locale/lang/zh-cn';
import { en, enSingular, type MessageKey } from './en';
import { zhCN } from './zh-CN';

export type Locale = 'en' | 'zh-CN';
export type { MessageKey };

const STORAGE_KEY = 'family-finance-locale';
const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = {
  en,
  'zh-CN': zhCN,
};

function readStoredLocale(): Locale {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return 'en';
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'zh-CN') {
      return saved;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'en';
}

const locale = ref<Locale>(readStoredLocale());

function syncDocumentMeta(next: Locale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = next;
  document.title = next === 'zh-CN' ? '日账 · 家庭理财版' : 'Family Finance';
}

syncDocumentMeta(locale.value);

export function setLocale(next: Locale): void {
  locale.value = next;
  syncDocumentMeta(next);
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access restrictions
    }
  }
}

export function toggleLocale(): void {
  setLocale(locale.value === 'en' ? 'zh-CN' : 'en');
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const dict = DICTIONARIES[locale.value] ?? en;
  const singular = locale.value === 'en' && Number(params?.count) === 1 ? enSingular[key] : undefined;
  let template = singular ?? dict[key] ?? en[key] ?? key;
  if (template.includes('{currency}')) {
    const code = params?.currency ?? useAuthStore().family?.currency ?? DEFAULT_CURRENCY;
    template = template.replaceAll('{currency}', String(code));
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export const elLocale = computed(() => (locale.value === 'zh-CN' ? elZhCn : elEn));

export function useI18n() {
  return {
    locale,
    elLocale,
    isZh: computed(() => locale.value === 'zh-CN'),
    t,
    setLocale,
    toggleLocale,
  };
}
