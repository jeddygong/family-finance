<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MESSAGES, inviteAcceptInputSchema } from '@family-finance/shared';
import { inspectInviteToken } from '../../api/auth';
import { ApiError, mapFieldErrors } from '../../api/client';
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
    await auth.acceptInvite(token, {
      nickname: parsed.data.nickname,
      email: parsed.data.email,
      password: parsed.data.password,
    });
    ui.showToast(t('auth.joinWelcome', { name: familyName.value }), 'success');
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
      <h1 class="invite-title">{{ t('auth.inviteInvalidTitle') }}</h1>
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
            <p class="eyebrow">{{ t('auth.inviteEyebrow') }}</p>
            <h1 class="invite-title">{{ t('auth.joinFamilyTitle', { name: familyName }) }}</h1>
          </div>
        </div>
        <p class="invite-sub">{{ t('auth.joinFamilySub') }}</p>
      </header>

      <FieldErrors :summary="errorSummary" />

      <el-form label-position="top" @submit.prevent="handleAccept">
        <el-form-item :label="t('auth.nickname')" required :error="fieldErrors.nickname">
          <el-input
            v-model="form.nickname"
            :placeholder="t('auth.nicknameUniquePlaceholder')"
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

        <el-form-item :label="t('auth.setPassword')" required :error="fieldErrors.password">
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

        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="submitting"
          class="btn-block"
        >
          {{ t('auth.joinFamilyBtn') }}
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
