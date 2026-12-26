<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UserPlus } from 'lucide-vue-next';
import { MESSAGES, inviteAcceptInputSchema } from '@family-finance/shared';
import { inspectInviteToken } from '../../api/auth';
import { ApiError, mapFieldErrors } from '../../api/client';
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
const familyName = ref('');

const form = reactive({
  nickname: '',
  email: '',
  password: '',
  confirmPassword: '',
});

const submitting = ref(false);
const errorSummary = ref('');
const fieldErrors = ref<Record<string, string>>({});

onMounted(async () => {
  try {
    const res = await inspectInviteToken(token);
    familyName.value = res.familyName;
  } catch (error) {
    invalidMessage.value = error instanceof ApiError ? error.message : MESSAGES.inviteInvalid;
  } finally {
    loading.value = false;
  }
});

async function handleAccept() {
  errorSummary.value = '';
  fieldErrors.value = {};

  const parsed = inviteAcceptInputSchema.safeParse({
    token,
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
    errorSummary.value = parsed.error.issues[0]?.message ?? '请检查输入项';
    return;
  }

  if (form.password !== form.confirmPassword) {
    fieldErrors.value = { confirmPassword: '两次输入的密码不一致' };
    errorSummary.value = '两次输入的密码不一致';
    return;
  }

  submitting.value = true;
  try {
    await auth.acceptInvite(token, {
      nickname: parsed.data.nickname,
      email: parsed.data.email,
      password: parsed.data.password,
    });
    ui.showToast(`欢迎加入「${familyName.value}」`, 'success');
    await router.replace('/');
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 404) {
        invalidMessage.value = error.message;
      } else {
        errorSummary.value = error.message;
        fieldErrors.value = mapFieldErrors(error.fieldErrors);
      }
    } else {
      errorSummary.value = MESSAGES.networkSaveFailed;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <el-card class="invite-card" shadow="never">
    <el-skeleton v-if="loading" :rows="4" animated />

    <div v-else-if="invalidMessage" class="stack-md">
      <h1 class="invite-title">邀请链接已失效</h1>
      <el-alert type="error" :title="invalidMessage" show-icon :closable="false" />
      <RouterLink to="/login">
        <el-button class="btn-block">返回登录页</el-button>
      </RouterLink>
    </div>

    <div v-else class="stack-lg">
      <header class="stack-sm">
        <div class="brand-row">
          <span class="brand-badge">
            <UserPlus :size="20" :stroke-width="1.75" />
          </span>
          <div>
            <p class="eyebrow">FAMILY INVITATION</p>
            <h1 class="invite-title">加入「{{ familyName }}」</h1>
          </div>
        </div>
        <p class="invite-sub">填写成员信息即可加入家庭账本并自动登录。</p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleAccept">
        <el-form-item label="昵称" required :error="fieldErrors.nickname">
          <el-input v-model="form.nickname" placeholder="1–12 字，不能与现有成员重名" maxlength="12" />
        </el-form-item>

        <el-form-item label="登录邮箱" required :error="fieldErrors.email">
          <el-input v-model="form.email" type="email" autocomplete="email" placeholder="name@example.com" />
        </el-form-item>

        <el-form-item label="设置密码" required :error="fieldErrors.password">
          <el-input
            v-model="form.password"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="8–64 位密码"
          />
        </el-form-item>

        <el-form-item label="确认密码" required :error="fieldErrors.confirmPassword">
          <el-input
            v-model="form.confirmPassword"
            type="password"
            show-password
            autocomplete="new-password"
            placeholder="再次输入密码"
          />
        </el-form-item>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          加入家庭账本
        </el-button>
      </el-form>
    </div>
  </el-card>
</template>

<style scoped>
.invite-card {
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

.invite-title {
  margin: 0.1rem 0 0;
  font-size: 21px;
  line-height: 28px;
  font-weight: 600;
}

.invite-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-muted);
}
</style>
