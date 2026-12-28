<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Lock } from 'lucide-vue-next';
import { MESSAGES } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import BrandLogo from '../../components/common/BrandLogo.vue';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const { t } = useI18n();

const form = reactive({
  email: '',
  password: '',
});

const submitting = ref(false);
const errorSummary = ref('');

async function handleLogin() {
  errorSummary.value = '';
  if (!form.email.trim() || !form.password) {
    errorSummary.value = MESSAGES.invalidCredentials;
    return;
  }

  submitting.value = true;
  try {
    await auth.login({
      email: form.email.trim(),
      password: form.password,
    });
    dict.reset();
    const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : '/';
    await router.replace(redirect.startsWith('/') ? redirect : '/');
  } catch (error) {
    if (error instanceof ApiError) {
      errorSummary.value = error.message;
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-card class="login-card" shadow="never">
    <div class="stack-lg">
      <header class="stack-sm">
        <div class="brand-row">
          <BrandLogo :size="42" :alt="t('brand.name')" />
          <div>
            <p class="eyebrow">{{ t('auth.loginEyebrow') }}</p>
            <h1 class="login-title">{{ t('auth.loginTitle') }}</h1>
          </div>
        </div>
        <p class="login-sub">{{ t('auth.loginSub') }}</p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleLogin">
        <el-form-item :label="t('auth.email')">
          <el-input
            v-model="form.email"
            size="large"
            type="email"
            autocomplete="email"
            :placeholder="t('auth.emailPlaceholder')"
          />
        </el-form-item>

        <el-form-item :label="t('auth.password')">
          <el-input
            v-model="form.password"
            size="large"
            type="password"
            show-password
            autocomplete="current-password"
            :placeholder="t('auth.passwordPlaceholder')"
          />
        </el-form-item>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          <Lock :size="15" :stroke-width="1.75" class="btn-ico" />
          <span>{{ t('auth.signIn') }}</span>
        </el-button>
      </el-form>

      <el-divider class="login-divider" />
      <p class="login-footnote">{{ t('auth.loginFootnote') }}</p>
    </div>
  </el-card>
</template>

<style scoped>
.login-card {
  width: 100%;
  max-width: 430px;
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.login-title {
  margin: 0.1rem 0 0;
  font-size: 22px;
  line-height: 28px;
  font-weight: 600;
}

.login-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-muted);
}

.btn-ico {
  margin-right: 6px;
}

.login-divider {
  margin: 0;
}

.login-footnote {
  margin: 0;
  font-size: 12px;
  color: var(--color-muted);
  text-align: center;
}
</style>
