<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  CURRENCY_CODES,
  DEFAULT_GAIN_COLOR,
  DEFAULT_TIMEZONE,
  GAIN_COLORS,
  INSTITUTION_PRESET_KEYS,
  INSTITUTION_PRESETS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  familyInitInputSchema,
  type InstitutionPreset,
} from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import BrandLogo from '../../components/common/BrandLogo.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { institutionLabel } from '../../i18n/domain';
import { currencyLabel, timeZoneOptions } from '../../i18n/preferences';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();
const { locale, t } = useI18n();
const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE;

const form = reactive({
  familyName: '',
  timezone: browserTimeZone,
  currency: '',
  gainColor: DEFAULT_GAIN_COLOR,
  institutionPreset: 'none' as InstitutionPreset,
  nickname: '',
  email: '',
  password: '',
  confirmPassword: '',
});

const timezones = computed(() => timeZoneOptions(browserTimeZone, locale.value));
const currencies = computed(() =>
  CURRENCY_CODES.map((code) => ({ value: code, label: currencyLabel(code, locale.value) })),
);
const presets = computed(() => {
  const regions = Intl.DisplayNames && new Intl.DisplayNames(locale.value, { type: 'region' });
  return INSTITUTION_PRESET_KEYS.map((value) => ({
    value,
    label: value === 'none' ? t('preferences.noPreset') : regions?.of(value) ?? value,
  }));
});
const presetHint = computed(() =>
  INSTITUTION_PRESETS[form.institutionPreset]
    .map(({ name }) => institutionLabel(name))
    .join(' · ') || t('preferences.noPresetHint'),
);

const submitting = ref(false);
const errorSummary = ref('');
const fieldErrors = ref<Record<string, string>>({});

async function handleSubmit() {
  errorSummary.value = '';
  fieldErrors.value = {};

  const parsed = familyInitInputSchema.safeParse({
    familyName: form.familyName,
    timezone: form.timezone,
    currency: form.currency,
    gainColor: form.gainColor,
    institutionPreset: form.institutionPreset,
    nickname: form.nickname,
    email: form.email,
    password: form.password,
  });

  if (!parsed.success) {
    const mapped: Record<string, string> = {};
    const labels: Record<string, string> = {
      familyName: t('preferences.invalidName'),
      nickname: t('preferences.invalidNickname'),
      email: t('preferences.invalidEmail'),
      timezone: t('preferences.invalidTimezone'),
      currency: t('preferences.chooseCurrency'),
      password: t('auth.passwordLengthRange', { min: MIN_PASSWORD_LENGTH, max: MAX_PASSWORD_LENGTH }),
    };
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '_root');
      if (!mapped[key]) mapped[key] = labels[key] ?? issue.message;
    }
    fieldErrors.value = mapped;
    errorSummary.value = Object.values(mapped)[0] ?? t('common.checkInput');
    return;
  }

  if (form.password !== form.confirmPassword) {
    fieldErrors.value = { confirmPassword: t('auth.passwordMismatch') };
    errorSummary.value = t('auth.passwordMismatch');
    return;
  }

  submitting.value = true;
  try {
    await auth.setup(parsed.data);
    ui.showToast(t('auth.setupSuccess'), 'success');
    await router.replace('/');
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.message;
      fieldErrors.value = mapFieldErrors(error.fieldErrors);
      if (error.status === 409) {
        await auth.bootstrap(true);
        await router.replace('/login');
      }
    } else {
      errorSummary.value = t('auth.setupFailed');
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-card class="auth-card" shadow="never">
    <div class="stack-lg">
      <header class="auth-header">
        <div class="auth-brand">
          <BrandLogo :size="42" :alt="t('brand.name')" />
          <div>
            <p class="eyebrow">{{ t('auth.setupEyebrow') }}</p>
            <h1 class="auth-title">{{ t('auth.setupTitle') }}</h1>
          </div>
        </div>
        <p class="auth-desc">{{ t('auth.setupDesc') }}</p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" :disabled="submitting" @submit.prevent="handleSubmit">
        <div class="form-grid form-grid-2">
          <el-form-item :label="t('auth.familyName')" required :error="fieldErrors.familyName">
            <el-input
              v-model="form.familyName"
              :placeholder="t('auth.familyNamePlaceholder')"
              maxlength="20"
            />
          </el-form-item>

          <el-form-item :label="t('auth.timezone')" required :error="fieldErrors.timezone">
            <el-select-v2 v-model="form.timezone" filterable :options="timezones" />
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item :label="t('preferences.currency')" required :error="fieldErrors.currency">
            <el-select
              v-model="form.currency"
              :placeholder="t('preferences.chooseCurrency')"
              filterable
              @change="fieldErrors.currency = ''"
            >
              <el-option
                v-for="option in currencies"
                :key="option.value"
                :value="option.value"
                :label="option.label"
              />
            </el-select>
            <p class="field-hint">{{ t('preferences.fixedCurrency') }}</p>
          </el-form-item>

          <el-form-item :label="t('preferences.gainColor')">
            <el-select v-model="form.gainColor">
              <el-option
                v-for="option in GAIN_COLORS"
                :key="option"
                :value="option"
                :label="t(option === 'red-up' ? 'preferences.redUp' : 'preferences.greenUp')"
              />
            </el-select>
            <p class="field-hint">{{ t('preferences.gainHint') }}</p>
          </el-form-item>
        </div>

        <details class="setup-presets">
          <summary>
            {{ t('preferences.preset') }} · {{ presets.find((p) => p.value === form.institutionPreset)?.label }}
          </summary>
          <el-form-item :error="fieldErrors.institutionPreset">
            <el-select v-model="form.institutionPreset" :aria-label="t('preferences.preset')">
              <el-option
                v-for="option in presets"
                :key="option.value"
                :value="option.value"
                :label="option.label"
              />
            </el-select>
            <p class="field-hint" aria-live="polite">{{ presetHint }}</p>
          </el-form-item>
        </details>

        <div class="form-grid form-grid-2">
          <el-form-item :label="t('auth.adminNickname')" required :error="fieldErrors.nickname">
            <el-input
              v-model="form.nickname"
              :placeholder="t('auth.adminNicknamePlaceholder')"
              maxlength="12"
            />
          </el-form-item>

          <el-form-item :label="t('auth.loginEmail')" required :error="fieldErrors.email">
            <el-input
              v-model="form.email"
              type="email"
              autocomplete="email"
              placeholder="name@example.com"
            />
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item :label="t('auth.loginPassword')" required :error="fieldErrors.password">
            <el-input
              v-model="form.password"
              type="password"
              show-password
              autocomplete="new-password"
              :placeholder="t('auth.passwordRulePlaceholder')"
            />
          </el-form-item>

          <el-form-item
            :label="t('auth.confirmPassword')"
            required
            :error="fieldErrors.confirmPassword"
          >
            <el-input
              v-model="form.confirmPassword"
              type="password"
              show-password
              autocomplete="new-password"
              :placeholder="t('auth.confirmPasswordPlaceholder')"
            />
          </el-form-item>
        </div>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          {{ t('auth.createAndEnter') }}
        </el-button>
      </el-form>
    </div>
  </el-card>
</template>

<style scoped>
.auth-card {
  width: 100%;
  max-width: 630px;
}

.auth-card .form-grid {
  row-gap: 0;
}

.auth-card .field-hint {
  margin: 0.35rem 0 0;
  line-height: 1.45;
}

.setup-presets {
  margin-bottom: 1.2rem;
}

.setup-presets summary {
  cursor: pointer;
  font-size: 13px;
  color: var(--color-accent);
}

.setup-presets[open] summary {
  margin-bottom: 0.6rem;
}

@media (max-width: 800px) {
  .auth-card {
    margin-top: 1.75rem;
  }
}

.auth-header {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.auth-title {
  margin: 0.1rem 0 0;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
}

.auth-desc {
  margin: 0;
  font-size: 13px;
  color: var(--color-muted);
}
</style>
