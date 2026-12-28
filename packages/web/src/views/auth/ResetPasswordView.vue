<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@family-finance/shared';
import { confirmPasswordReset, inspectPasswordResetToken } from '../../api/auth';
import { ApiError } from '../../api/client';
import BrandLogo from '../../components/common/BrandLogo.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { localizeMessage } from '../../i18n/domain';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();
const { t } = useI18n();

const token = String(route.params.token ?? '');
const loading = ref(true);
const invalidMessage = ref('');
const targetNickname = ref('');
const targetEmail = ref('');

const form = reactive({
  password: '',
  confirmPassword: '',
});
const submitting = ref(false);
const errorSummary = ref('');

onMounted(async () => {
  try {
    const res = await inspectPasswordResetToken(token);
    targetNickname.value = res.nickname;
    targetEmail.value = res.email;
  } catch (error) {
    invalidMessage.value =
      error instanceof ApiError ? error.message : t('auth.resetInvalidDefault');
  } finally {
    loading.value = false;
  }
});

async function handleConfirm() {
  errorSummary.value = '';
  if (form.password.length < MIN_PASSWORD_LENGTH || form.password.length > MAX_PASSWORD_LENGTH) {
    errorSummary.value = t('auth.passwordLengthRange', {
      min: MIN_PASSWORD_LENGTH,
      max: MAX_PASSWORD_LENGTH,
    });
    return;
  }
  if (form.password !== form.confirmPassword) {
    errorSummary.value = t('auth.passwordMismatch');
    return;
  }

  submitting.value = true;
  try {
    await confirmPasswordReset(token, { password: form.password });
    auth.clearSession();
    ui.showToast(t('auth.resetSuccess'), 'success');
    await router.replace('/login');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      invalidMessage.value = error.message;
    } else if (error instanceof ApiError) {
      errorSummary.value = error.message;
    } else {
      errorSummary.value = t('auth.resetFailed');
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-card class="reset-card" shadow="never">
    <el-skeleton v-if="loading" :rows="4" animated />

    <div v-else-if="invalidMessage" class="stack-md">
      <h1 class="reset-title">{{ t('auth.resetInvalidTitle') }}</h1>
      <el-alert
        type="error"
        :title="localizeMessage(invalidMessage)"
        show-icon
        :closable="false"
      />
      <RouterLink to="/login">
        <el-button class="btn-block">{{ t('auth.backToLogin') }}</el-button>
      </RouterLink>
    </div>

    <div v-else class="stack-lg">
      <header class="stack-sm">
        <div class="brand-row">
          <BrandLogo :size="42" :alt="t('brand.name')" />
          <div>
            <p class="eyebrow">{{ t('auth.resetEyebrow') }}</p>
            <h1 class="reset-title">{{ t('auth.resetTitle') }}</h1>
          </div>
        </div>
        <p class="reset-sub">
          {{ t('auth.resetSubPrefix') }}<strong>{{ targetNickname }}</strong> (<span class="mono">{{
            targetEmail
          }}</span
          >){{ t('auth.resetSubSuffix') }}
        </p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleConfirm">
        <el-form-item :label="t('auth.newPassword')" required>
          <el-input
            v-model="form.password"
            type="password"
            show-password
            autocomplete="new-password"
            :placeholder="t('auth.newPasswordPlaceholder')"
          />
        </el-form-item>

        <el-form-item :label="t('auth.confirmNewPassword')" required>
          <el-input
            v-model="form.confirmPassword"
            type="password"
            show-password
            autocomplete="new-password"
            :placeholder="t('auth.confirmPasswordPlaceholder')"
          />
        </el-form-item>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          {{ t('auth.saveNewPassword') }}
        </el-button>
      </el-form>
    </div>
  </el-card>
</template>

<style scoped>
.reset-card {
  width: 100%;
  max-width: 450px;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.reset-title {
  margin: 0.1rem 0 0;
  font-size: 21px;
  line-height: 28px;
  font-weight: 600;
}

.reset-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-muted);
}
</style>
