<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { BookOpenCheck, Lock } from 'lucide-vue-next';
import { MESSAGES } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();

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
          <span class="brand-badge">
            <BookOpenCheck :size="20" :stroke-width="1.75" />
          </span>
          <div>
            <p class="eyebrow">FAMILY FINANCE</p>
            <h1 class="login-title">登录日账 · 家庭版</h1>
          </div>
        </div>
        <p class="login-sub">家庭私有账本，仅限受邀家庭成员登录使用。</p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleLogin">
        <el-form-item label="邮箱">
          <el-input
            v-model="form.email"
            size="large"
            type="email"
            autocomplete="email"
            placeholder="请输入登录邮箱"
          />
        </el-form-item>

        <el-form-item label="密码">
          <el-input
            v-model="form.password"
            size="large"
            type="password"
            show-password
            autocomplete="current-password"
            placeholder="请输入密码"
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
          <span>登录</span>
        </el-button>
      </el-form>

      <el-divider class="login-divider" />
      <p class="login-footnote">忘记密码？请联系家庭管理员在成员列表中生成一次性重置链接。</p>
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

.brand-badge {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: linear-gradient(135deg, var(--color-accent) 0%, var(--color-ink) 100%);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  box-shadow: 0 6px 14px -4px rgba(0, 81, 213, 0.4);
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
