<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { BookOpenCheck } from 'lucide-vue-next';
import { DEFAULT_TIMEZONE, familyInitInputSchema } from '@family-finance/shared';
import { ApiError, mapFieldErrors } from '../../api/client';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const ui = useUiStore();

const commonTimezones = [
  { value: 'Asia/Shanghai', label: '中国标准时间 (Asia/Shanghai)' },
  { value: 'Asia/Hong_Kong', label: '香港时间 (Asia/Hong_Kong)' },
  { value: 'Asia/Taipei', label: '台北时间 (Asia/Taipei)' },
  { value: 'Asia/Tokyo', label: '东京时间 (Asia/Tokyo)' },
  { value: 'Asia/Singapore', label: '新加坡时间 (Asia/Singapore)' },
  { value: 'America/Los_Angeles', label: '太平洋时间 (America/Los_Angeles)' },
  { value: 'America/New_York', label: '美东时间 (America/New_York)' },
  { value: 'Europe/London', label: '伦敦时间 (Europe/London)' },
];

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
    await auth.setup(parsed.data);
    ui.showToast('家庭账本初始化完成', 'success');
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
      errorSummary.value = '初始化失败，请稍后重试';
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
          <span class="brand-badge">
            <BookOpenCheck :size="20" :stroke-width="1.75" />
          </span>
          <div>
            <p class="eyebrow">FAMILY FINANCE · INITIALIZE</p>
            <h1 class="auth-title">初始化家庭账本</h1>
          </div>
        </div>
        <p class="auth-desc">
          首次部署仅需一次初始化，系统将自动创建 14 个预置收支分类与 3 个预置理财机构。
        </p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleSubmit">
        <div class="form-grid form-grid-2">
          <el-form-item label="家庭名称" required :error="fieldErrors.familyName">
            <el-input v-model="form.familyName" placeholder="请输入家庭名称" maxlength="20" />
          </el-form-item>

          <el-form-item label="家庭时区" required :error="fieldErrors.timezone">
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
          <el-form-item label="管理员昵称" required :error="fieldErrors.nickname">
            <el-input v-model="form.nickname" placeholder="1–12 字，家庭内唯一" maxlength="12" />
          </el-form-item>

          <el-form-item label="登录邮箱" required :error="fieldErrors.email">
            <el-input
              v-model="form.email"
              type="email"
              autocomplete="email"
              placeholder="name@example.com"
            />
          </el-form-item>
        </div>

        <div class="form-grid form-grid-2">
          <el-form-item label="登录密码" required :error="fieldErrors.password">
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
        </div>

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          创建家庭账本并进入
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
