import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { DEFAULT_TIMEZONE, todayInTimeZone } from '@family-finance/shared';
import {
  acceptInviteToken,
  fetchBootstrap,
  loginWithPassword,
  logoutSession,
  setupFamily,
  type AuthSessionResponse,
  type FamilyInfo,
  type UserPreferences,
  type UserProfile,
} from '../api/auth';

export const useAuthStore = defineStore('auth', () => {
  const bootstrapped = ref(false);
  const initialized = ref(false);
  const user = ref<UserProfile | null>(null);
  const family = ref<FamilyInfo | null>(null);
  const preferences = ref<UserPreferences | null>(null);
  const today = ref<string>(todayInTimeZone(DEFAULT_TIMEZONE));

  const isAuthenticated = computed(() => user.value !== null);
  const isAdmin = computed(() => user.value?.role === 'admin');

  function applySession(data: AuthSessionResponse): void {
    bootstrapped.value = true;
    initialized.value = true;
    user.value = data.user;
    family.value = data.family;
    preferences.value = data.preferences;
    today.value = data.today;
  }

  function clearSession(): void {
    user.value = null;
    family.value = null;
    preferences.value = null;
  }

  async function bootstrap(force = false): Promise<void> {
    if (bootstrapped.value && !force) return;
    const data = await fetchBootstrap();
    bootstrapped.value = true;
    initialized.value = data.initialized;
    user.value = data.user;
    family.value = data.family;
    preferences.value = data.preferences;
    today.value = data.today;
  }

  async function setup(payload: {
    familyName: string;
    timezone: string;
    nickname: string;
    email: string;
    password: string;
  }): Promise<AuthSessionResponse> {
    const data = await setupFamily(payload);
    applySession(data);
    return data;
  }

  async function login(payload: {
    email: string;
    password: string;
  }): Promise<AuthSessionResponse> {
    const data = await loginWithPassword(payload);
    applySession(data);
    return data;
  }

  async function acceptInvite(
    token: string,
    payload: { nickname: string; email: string; password: string },
  ): Promise<AuthSessionResponse> {
    const data = await acceptInviteToken(token, payload);
    applySession(data);
    return data;
  }

  async function logout(): Promise<void> {
    try {
      await logoutSession();
    } finally {
      clearSession();
    }
  }

  function setToday(nextToday: string): void {
    if (nextToday) today.value = nextToday;
  }

  function setFamily(nextFamily: FamilyInfo): void {
    family.value = nextFamily;
  }

  function setUser(nextUser: UserProfile): void {
    user.value = nextUser;
  }

  function setPreferences(nextPreferences: UserPreferences): void {
    preferences.value = nextPreferences;
  }

  function patchLastCategory(type: 'expense' | 'income', categoryId: string): void {
    const current = preferences.value ?? {
      lastExpenseCategoryId: null,
      lastIncomeCategoryId: null,
      lastInstitutionId: null,
    };
    preferences.value =
      type === 'expense'
        ? { ...current, lastExpenseCategoryId: categoryId }
        : { ...current, lastIncomeCategoryId: categoryId };
  }

  function patchLastInstitution(institutionId: string): void {
    const current = preferences.value ?? {
      lastExpenseCategoryId: null,
      lastIncomeCategoryId: null,
      lastInstitutionId: null,
    };
    preferences.value = { ...current, lastInstitutionId: institutionId };
  }

  return {
    bootstrapped,
    initialized,
    user,
    family,
    preferences,
    today,
    isAuthenticated,
    isAdmin,
    bootstrap,
    setup,
    login,
    acceptInvite,
    logout,
    clearSession,
    setToday,
    setFamily,
    setUser,
    setPreferences,
    patchLastCategory,
    patchLastInstitution,
  };
});
