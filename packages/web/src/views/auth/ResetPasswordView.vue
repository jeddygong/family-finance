<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { KeyRound } from 'lucide-vue-next';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@family-finance/shared';
import { confirmPasswordReset, inspectPasswordResetToken } from '../../api/auth';
import { ApiError } from '../../api/client';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();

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
      error instanceof ApiError ? error.message : '重置密码链接已失效，请联系管理员重新生成';
  } finally {
    loading.value = false;
  }
});

async function handleConfirm() {
  errorSummary.value = '';
  if (form.password.length < MIN_PASSWORD_LENGTH || form.password.length > MAX_PASSWORD_LENGTH) {
    errorSummary.value = `密码长度需为 ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} 位`;
    return;
  }
  if (form.password !== form.confirmPassword) {
    errorSummary.value = '两次输入的密码不一致';
    return;
  }

  submitting.value = true;
  try {
    await confirmPasswordReset(token, { password: form.password });
    auth.clearSession();
    ui.showToast('密码已重置，请使用新密码登录', 'success');
    await router.replace('/login');
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      invalidMessage.value = error.message;
    } else if (error instanceof ApiError) {
      errorSummary.value = error.message;
    } else {
      errorSummary.value = '重置失败，请稍后重试';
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
      <h1 class="reset-title">重置链接已失效</h1>
      <el-alert type="error" :title="invalidMessage" show-icon :closable="false" />
      <RouterLink to="/login">
        <el-button class="btn-block">返回登录页</el-button>
      </RouterLink>
    </div>

    <div v-else class="stack-lg">
      <header class="stack-sm">
        <div class="brand-row">
          <span class="brand-badge">
            <KeyRound :size="20" :stroke-width="1.75" />
          </span>
          <div>
            <p class="eyebrow">PASSWORD RESET</p>
            <h1 class="reset-title">重置登录密码</h1>
          </div>
        </div>
        <p class="reset-sub">
          账号：<strong>{{ targetNickname }}</strong>（<span class="mono">{{ targetEmail }}</span>）。重设后旧设备会话将自动下线。
        </p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleConfirm">
        <el-form-item label="新密码" required>
          <el-input
            v-model="form.password"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="8–64 位新密码"
          />
        </el-form-item>

        <el-form-item label="确认新密码" required>
          <el-input
            v-model="form.confirmPassword"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="再次输入新密码"
          />
        </el-form-item>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          保存新密码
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
