<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { DEFAULT_TIMEZONE, familyInitInputSchema } from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import BrandLogo from '../../components/common/BrandLogo.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();
const { isZh, t } = useI18n();

const commonTimezones = computed(() =>
  isZh.value
    ? [
        { value: 'Asia/Shanghai', label: '中国标准时间 (Asia/Shanghai)' },
        { value: 'Asia/Hong_Kong', label: '香港时间 (Asia/Hong_Kong)' },
        { value: 'Asia/Taipei', label: '台北时间 (Asia/Taipei)' },
        { value: 'Asia/Tokyo', label: '东京时间 (Asia/Tokyo)' },
        { value: 'Asia/Singapore', label: '新加坡时间 (Asia/Singapore)' },
        { value: 'America/Los_Angeles', label: '太平洋时间 (America/Los_Angeles)' },
        { value: 'America/New_York', label: '美东时间 (America/New_York)' },
        { value: 'Europe/London', label: '伦敦时间 (Europe/London)' },
      ]
    : [
        { value: 'Asia/Shanghai', label: 'China Standard Time (Asia/Shanghai)' },
        { value: 'Asia/Hong_Kong', label: 'Hong Kong (Asia/Hong_Kong)' },
        { value: 'Asia/Taipei', label: 'Taipei (Asia/Taipei)' },
        { value: 'Asia/Tokyo', label: 'Tokyo (Asia/Tokyo)' },
        { value: 'Asia/Singapore', label: 'Singapore (Asia/Singapore)' },
        { value: 'America/Los_Angeles', label: 'Pacific Time (America/Los_Angeles)' },
        { value: 'America/New_York', label: 'Eastern Time (America/New_York)' },
        { value: 'Europe/London', label: 'London (Europe/London)' },
      ],
);

const form = reactive({
  familyName: '',
  timezone: DEFAULT_TIMEZONE,
  nickname: '',
  email: '',
  password: '',
  confirmPassword: '',
});

const submitting = ref(false);
const errorSummary = ref('');
const fieldErrors = ref<Record<string, string>>({});

async function handleSubmit() {
  errorSummary.value = '';
  fieldErrors.value = {};

  const parsed = familyInitInputSchema.safeParse({
    familyName: form.familyName,
    timezone: form.timezone,
    nickname: form.nickname,
    email: form.email,
    password: form.password,
  });

  if (!parsed.success) {
    const mapped: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '_root');
      if (!mapped[key]) mapped[key] = issue.message;
    }
    fieldErrors.value = mapped;
    errorSummary.value = parsed.error.issues[0]?.message ?? t('common.checkInput');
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

      <el-form label-position="top" @submit.prevent="handleSubmit">
        <div class="form-grid form-grid-2">
          <el-form-item :label="t('auth.familyName')" required :error="fieldErrors.familyName">
            <el-input
              v-model="form.familyName"
              :placeholder="t('auth.familyNamePlaceholder')"
              maxlength="20"
            />
          </el-form-item>

          <el-form-item :label="t('auth.timezone')" required :error="fieldErrors.timezone">
            <el-select v-model="form.timezone" style="width: 100%">
              <el-option
                v-for="tz in commonTimezones"
                :key="tz.value"
                :label="tz.label"
                :value="tz.value"
              />
            </el-select>
          </el-form-item>
        </div>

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
  max-width: 580px;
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
