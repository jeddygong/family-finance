<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  DEFAULT_CURRENCY,
  DEFAULT_GAIN_COLOR,
  DEFAULT_TIMEZONE,
  GAIN_COLORS,
  type GainColor,
} from '@family-finance/shared';
import {
  Building2,
  Check,
  ChevronRight,
  LogOut,
  Tags,
  Upload,
  Users,
} from 'lucide-vue-next';
import { changeMyPassword, updateMyPreferences, updateMyProfile } from '../../api/auth';
import { ApiError } from '../../api/client';
import { updateFamilyInfo } from '../../api/family';
import FieldErrors from '../../components/common/FieldErrors.vue';
import LanguageToggle from '../../components/common/LanguageToggle.vue';
import { isDemo } from '../../demo-mode';
import { useI18n } from '../../i18n';
import { currencyLabel, timeZoneOptions } from '../../i18n/preferences';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';
import MarketSettingsPanel from './MarketSettingsPanel.vue';

const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const { locale, t } = useI18n();

const timezones = computed(() => timeZoneOptions(auth.family?.timezone ?? DEFAULT_TIMEZONE, locale.value));
const gainColor = computed(() => auth.preferences?.gainColor ?? DEFAULT_GAIN_COLOR);
const colorSaving = ref(false);

const profileNickname = ref(auth.user?.nickname ?? '');
const profileSaving = ref(false);
const profileError = ref('');

const familyForm = reactive({
  name: auth.family?.name ?? '',
  timezone: auth.family?.timezone ?? DEFAULT_TIMEZONE,
});
const familySaving = ref(false);
const familyError = ref('');

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const passwordSaving = ref(false);
const passwordError = ref('');

const adminLinks = computed(() => [
  {
    to: '/settings/members',
    title: t('settings.linkMembersTitle'),
    desc: t('settings.linkMembersDesc'),
    icon: Users,
  },
  {
    to: '/settings/categories',
    title: t('settings.linkCategoriesTitle'),
    desc: t('settings.linkCategoriesDesc'),
    icon: Tags,
  },
  {
    to: '/settings/institutions',
    title: t('settings.linkInstitutionsTitle'),
    desc: t('settings.linkInstitutionsDesc'),
    icon: Building2,
  },
  {
    to: '/settings/csv-import',
    title: t('settings.linkCsvTitle'),
    desc: t('settings.linkCsvDesc'),
    icon: Upload,
  },
]);

onMounted(async () => {
  await dict.loadMembers();
  profileNickname.value = auth.user?.nickname ?? '';
  familyForm.name = auth.family?.name ?? '';
  familyForm.timezone = auth.family?.timezone ?? DEFAULT_TIMEZONE;
});

async function handleGainColor(value: GainColor) {
  if (colorSaving.value || value === gainColor.value) return;
  colorSaving.value = true;
  try {
    const { preferences } = await updateMyPreferences({ gainColor: value });
    auth.setPreferences(preferences);
    ui.showToast(t('preferences.gainSaved'), 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.saveFailed'), 'error');
  } finally {
    colorSaving.value = false;
  }
}

async function handleSaveProfile() {
  profileError.value = '';
  profileSaving.value = true;
  try {
    const res = await updateMyProfile({ nickname: profileNickname.value.trim() });
    auth.setUser(res.user);
    await dict.loadMembers(true);
    ui.showToast(t('settings.nicknameSaved'), 'success');
  } catch (error) {
    profileError.value = error instanceof ApiError ? error.message : t('common.saveFailed');
  } finally {
    profileSaving.value = false;
  }
}

async function handleSaveFamily() {
  familyError.value = '';
  familySaving.value = true;
  try {
    const res = await updateFamilyInfo({
      name: familyForm.name.trim(),
      timezone: familyForm.timezone,
    });
    auth.setFamily(res.family);
    auth.setToday(res.today);
    ui.showToast(t('settings.familySaved'), 'success');
  } catch (error) {
    familyError.value = error instanceof ApiError ? error.message : t('common.saveFailed');
  } finally {
    familySaving.value = false;
  }
}

async function handleChangePassword() {
  passwordError.value = '';
  if (passwordForm.newPassword !== passwordForm.confirmPassword) {
    passwordError.value = t('auth.passwordMismatch');
    return;
  }
  passwordSaving.value = true;
  try {
    const res = await changeMyPassword({
      currentPassword: passwordForm.currentPassword,
      newPassword: passwordForm.newPassword,
    });
    passwordForm.currentPassword = '';
    passwordForm.newPassword = '';
    passwordForm.confirmPassword = '';
    ui.showToast(res.message || t('settings.passwordUpdated'), 'success');
  } catch (error) {
    passwordError.value =
      error instanceof ApiError ? error.message : t('settings.passwordFailed');
  } finally {
    passwordSaving.value = false;
  }
}

async function handleLogout() {
  await auth.logout();
  dict.reset();
  await router.replace('/login');
}
</script>

<template>
  <section class="stack-lg">
    <header class="page-header">
      <div>
        <p class="eyebrow">{{ t('settings.eyebrow') }}</p>
        <h1 class="page-title">{{ t('settings.title') }}</h1>
      </div>
      <el-button @click="handleLogout">
        <LogOut :size="15" :stroke-width="1.75" style="margin-right: 6px" />
        <span>{{ t('nav.logout') }}</span>
      </el-button>
    </header>

    <!-- Admin Management Entries -->
    <section v-if="auth.isAdmin" class="stack-sm">
      <h2 class="section-title">{{ t('settings.adminTools') }}</h2>
      <div class="admin-grid">
        <RouterLink v-for="link in adminLinks" :key="link.to" :to="link.to" class="admin-link-wrap">
          <el-card shadow="hover" class="admin-card">
            <div class="admin-link">
              <div class="admin-icon">
                <component :is="link.icon" :size="18" :stroke-width="1.75" />
              </div>
              <div class="admin-text">
                <strong>{{ link.title }}</strong>
                <span>{{ link.desc }}</span>
              </div>
              <ChevronRight :size="18" :stroke-width="1.75" class="chevron" />
            </div>
          </el-card>
        </RouterLink>
      </div>
    </section>

    <MarketSettingsPanel v-if="auth.isAdmin && !isDemo" />

    <div class="settings-grid">
      <!-- Family Info -->
      <el-card shadow="never">
        <template #header>
          <div class="row-between">
            <h2 class="section-title">{{ t('settings.familyInfo') }}</h2>
            <el-tag :type="auth.isAdmin ? 'primary' : 'info'" effect="plain" size="small">
              {{ auth.isAdmin ? t('settings.adminEditable') : t('common.readOnly') }}
            </el-tag>
          </div>
        </template>

        <div class="stack-md">
          <FieldErrors :summary="familyError" />

          <el-form label-position="top" @submit.prevent="handleSaveFamily">
            <el-form-item :label="t('settings.familyName')">
              <el-input
                v-model="familyForm.name"
                :disabled="!auth.isAdmin"
                maxlength="20"
                show-word-limit
                :placeholder="t('settings.familyNamePlaceholder')"
              />
            </el-form-item>

            <el-form-item :label="t('settings.timezoneLabel')">
              <el-select-v2
                v-model="familyForm.timezone"
                :disabled="!auth.isAdmin"
                :options="timezones"
                filterable
              />
            </el-form-item>

            <el-form-item :label="t('preferences.currency')">
              <el-input
                :model-value="currencyLabel(auth.family?.currency ?? DEFAULT_CURRENCY, locale)"
                readonly
              >
                <template #suffix>
                  <span class="field-hint">{{ t('common.readOnly') }}</span>
                </template>
              </el-input>
            </el-form-item>

            <el-button
              v-if="auth.isAdmin"
              type="primary"
              native-type="submit"
              :loading="familySaving"
            >
              {{ t('settings.saveFamily') }}
            </el-button>
          </el-form>
        </div>
      </el-card>

      <!-- Profile -->
      <el-card shadow="never">
        <template #header>
          <div class="row-between">
            <h2 class="section-title">{{ t('settings.profile') }}</h2>
            <el-tag :type="auth.isAdmin ? 'primary' : 'info'" effect="light" size="small">
              {{ auth.isAdmin ? t('settings.roleAdmin') : t('settings.roleMember') }}
            </el-tag>
          </div>
        </template>

        <div class="stack-md">
          <FieldErrors :summary="profileError" />

          <el-form label-position="top" @submit.prevent="handleSaveProfile">
            <el-form-item :label="t('settings.loginEmail')">
              <el-input :model-value="auth.user?.email ?? ''" disabled class="mono" />
            </el-form-item>

            <el-form-item :label="t('settings.nickname')">
              <el-input
                v-model="profileNickname"
                maxlength="12"
                show-word-limit
                :placeholder="t('settings.nicknamePlaceholder')"
              />
            </el-form-item>

            <el-button type="primary" native-type="submit" :loading="profileSaving">
              {{ t('settings.updateNickname') }}
            </el-button>
          </el-form>
        </div>
      </el-card>

      <!-- Change Password -->
      <el-card shadow="never">
        <template #header>
          <h2 class="section-title">{{ t('settings.changePassword') }}</h2>
        </template>

        <div class="stack-md">
          <p class="field-hint">{{ t('settings.changePasswordHint') }}</p>

          <FieldErrors :summary="passwordError" />

          <el-form label-position="top" @submit.prevent="handleChangePassword">
            <el-form-item :label="t('settings.currentPassword')">
              <el-input
                v-model="passwordForm.currentPassword"
                type="password"
                show-password
                autocomplete="current-password"
                :placeholder="t('settings.currentPasswordPlaceholder')"
              />
            </el-form-item>

            <el-form-item :label="t('settings.newPassword')">
              <el-input
                v-model="passwordForm.newPassword"
                type="password"
                show-password
                autocomplete="new-password"
                :placeholder="t('settings.newPasswordPlaceholder')"
              />
            </el-form-item>

            <el-form-item :label="t('settings.confirmNewPassword')">
              <el-input
                v-model="passwordForm.confirmPassword"
                type="password"
                show-password
                autocomplete="new-password"
                :placeholder="t('settings.confirmNewPasswordPlaceholder')"
              />
            </el-form-item>

            <el-button native-type="submit" :loading="passwordSaving">
              {{ t('settings.updatePassword') }}
            </el-button>
          </el-form>
        </div>
      </el-card>

      <!-- Display Preferences -->
      <el-card shadow="never">
        <template #header>
          <h2 class="section-title">{{ t('preferences.display') }}</h2>
        </template>

        <div class="row-between row-wrap">
          <span>{{ t('settings.languageTitle') }}</span>
          <LanguageToggle />
        </div>

        <div class="color-section stack-sm">
          <div>
            <span id="investment-colors">{{ t('preferences.gainColor') }}</span>
            <p class="field-hint">{{ t('preferences.gainHint') }}</p>
          </div>
          <div
            class="color-options"
            role="group"
            aria-labelledby="investment-colors"
            :aria-busy="colorSaving"
          >
            <button
              v-for="option in GAIN_COLORS"
              :key="option"
              type="button"
              class="color-option"
              :class="option"
              :aria-pressed="gainColor === option"
              :disabled="colorSaving"
              @click="handleGainColor(option)"
            >
              <span class="option-title">
                {{ t(option === 'red-up' ? 'preferences.redUp' : 'preferences.greenUp') }}
                <Check v-if="gainColor === option" :size="16" aria-hidden="true" />
              </span>
              <span class="color-sample mono" aria-hidden="true">
                <span class="profit">+2.50%</span>
                <span class="loss">−1.20%</span>
              </span>
            </button>
          </div>
        </div>
      </el-card>
    </div>
  </section>
</template>

<style scoped>
.admin-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.85rem;
}

@media (min-width: 768px) {
  .admin-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.admin-link-wrap {
  display: block;
  text-decoration: none;
}

.admin-card {
  transition: transform 0.15s ease, border-color 0.15s ease;
}

.admin-link-wrap:hover .admin-card {
  border-color: var(--color-border-strong) !important;
  transform: translateY(-1px);
}

.admin-link {
  display: flex;
  align-items: center;
  gap: 0.85rem;
}

.admin-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--color-surface-low);
  color: var(--color-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.admin-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.admin-text strong {
  font-size: 14px;
  color: var(--color-ink);
}

.admin-text span {
  font-size: 12px;
  color: var(--color-muted);
}

.chevron {
  color: var(--color-placeholder);
  flex-shrink: 0;
}

.settings-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
}

.color-section {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--color-border);
}

.color-section p {
  margin: 0.25rem 0 0;
}

.color-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 176px), 1fr));
  gap: 0.6rem;
}

.color-option {
  display: grid;
  gap: 0.35rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-ink);
  text-align: left;
  font-size: 13px;
}

.color-option[aria-pressed="true"] {
  color: var(--color-accent);
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.option-title,
.color-sample {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.option-title {
  justify-content: space-between;
}

.option-title svg {
  flex-shrink: 0;
}

.red-up .profit,
.green-up .loss {
  color: var(--color-rose);
}

.red-up .loss,
.green-up .profit {
  color: var(--color-emerald);
}

@media (min-width: 1024px) {
  .settings-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}
</style>
