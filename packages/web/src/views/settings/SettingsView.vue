<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  Building2,
  ChevronRight,
  LogOut,
  Tags,
  Upload,
  Users,
} from 'lucide-vue-next';
import { changeMyPassword, updateMyProfile } from '../../api/auth';
import { ApiError } from '../../api/client';
import { updateFamilyInfo } from '../../api/family';
import FieldErrors from '../../components/common/FieldErrors.vue';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();

const commonTimezones = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Singapore',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
];

const profileNickname = ref(auth.user?.nickname ?? '');
const profileSaving = ref(false);
const profileError = ref('');

const familyForm = reactive({
  name: auth.family?.name ?? '',
  timezone: auth.family?.timezone ?? 'Asia/Shanghai',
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

const adminLinks = [
  {
    to: '/settings/members',
    title: '家庭成员与邀请',
    desc: '生成邀请链接、调整角色、发放重置密码链接、移除成员',
    icon: Users,
  },
  {
    to: '/settings/categories',
    title: '收支分类管理',
    desc: '新增自定义分类、停用/启用或删除未使用分类',
    icon: Tags,
  },
  {
    to: '/settings/institutions',
    title: '理财机构管理',
    desc: '新增理财机构、修改机构名称、清理无产品机构',
    icon: Building2,
  },
  {
    to: '/settings/csv-import',
    title: '导入 CSV 旧账',
    desc: '兼容 v1 7 列与家庭版 8 列 CSV，自动去重与原子校验',
    icon: Upload,
  },
];

onMounted(async () => {
  await dict.loadMembers();
  profileNickname.value = auth.user?.nickname ?? '';
  familyForm.name = auth.family?.name ?? '';
  familyForm.timezone = auth.family?.timezone ?? 'Asia/Shanghai';
});

async function handleSaveProfile() {
  profileError.value = '';
  profileSaving.value = true;
  try {
    const res = await updateMyProfile({ nickname: profileNickname.value.trim() });
    auth.setUser(res.user);
    await dict.loadMembers(true);
    ui.showToast('昵称已更新', 'success');
  } catch (error) {
    profileError.value = error instanceof ApiError ? error.message : '保存失败';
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
    ui.showToast('家庭设置已更新', 'success');
  } catch (error) {
    familyError.value = error instanceof ApiError ? error.message : '保存失败';
  } finally {
    familySaving.value = false;
  }
}

async function handleChangePassword() {
  passwordError.value = '';
  if (passwordForm.newPassword !== passwordForm.confirmPassword) {
    passwordError.value = '两次输入的新密码不一致';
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
    ui.showToast(res.message || '密码已更新', 'success');
  } catch (error) {
    passwordError.value = error instanceof ApiError ? error.message : '修改密码失败';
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
        <p class="eyebrow">FAMILY & SETTINGS</p>
        <h1 class="page-title">家庭与设置</h1>
      </div>
      <el-button @click="handleLogout">
        <LogOut :size="15" :stroke-width="1.75" style="margin-right: 6px" />
        <span>退出登录</span>
      </el-button>
    </header>

    <!-- Admin Management Entries -->
    <section v-if="auth.isAdmin" class="stack-sm">
      <h2 class="section-title">管理员工具</h2>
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

    <div class="settings-grid">
      <!-- Family Info -->
      <el-card shadow="never">
        <template #header>
          <div class="row-between">
            <h2 class="section-title">家庭信息</h2>
            <el-tag :type="auth.isAdmin ? 'primary' : 'info'" effect="plain" size="small">
              {{ auth.isAdmin ? '管理员可编辑' : '只读' }}
            </el-tag>
          </div>
        </template>

        <div class="stack-md">
          <FieldErrors :summary="familyError" />

          <el-form label-position="top" @submit.prevent="handleSaveFamily">
            <el-form-item label="家庭名称">
              <el-input
                v-model="familyForm.name"
                :disabled="!auth.isAdmin"
                maxlength="20"
                show-word-limit
                placeholder="请输入家庭名称"
              />
            </el-form-item>

            <el-form-item label="家庭时区（决定全家的「今天」）">
              <el-select
                v-model="familyForm.timezone"
                :disabled="!auth.isAdmin"
                filterable
                style="width: 100%"
              >
                <el-option
                  v-if="!commonTimezones.includes(familyForm.timezone)"
                  :label="familyForm.timezone"
                  :value="familyForm.timezone"
                />
                <el-option
                  v-for="tz in commonTimezones"
                  :key="tz"
                  :label="tz"
                  :value="tz"
                />
              </el-select>
            </el-form-item>

            <el-button
              v-if="auth.isAdmin"
              type="primary"
              native-type="submit"
              :loading="familySaving"
            >
              保存家庭设置
            </el-button>
          </el-form>
        </div>
      </el-card>

      <!-- Profile -->
      <el-card shadow="never">
        <template #header>
          <div class="row-between">
            <h2 class="section-title">个人资料</h2>
            <el-tag :type="auth.isAdmin ? 'primary' : 'info'" effect="light" size="small">
              {{ auth.isAdmin ? '管理员' : '普通成员' }}
            </el-tag>
          </div>
        </template>

        <div class="stack-md">
          <FieldErrors :summary="profileError" />

          <el-form label-position="top" @submit.prevent="handleSaveProfile">
            <el-form-item label="登录邮箱">
              <el-input :model-value="auth.user?.email ?? ''" disabled class="mono" />
            </el-form-item>

            <el-form-item label="昵称">
              <el-input
                v-model="profileNickname"
                maxlength="12"
                show-word-limit
                placeholder="请输入昵称"
              />
            </el-form-item>

            <el-button type="primary" native-type="submit" :loading="profileSaving">
              更新昵称
            </el-button>
          </el-form>
        </div>
      </el-card>

      <!-- Change Password -->
      <el-card shadow="never">
        <template #header>
          <h2 class="section-title">修改密码</h2>
        </template>

        <div class="stack-md">
          <p class="field-hint">修改成功后除当前设备外的其他登录会话将自动下线。</p>

          <FieldErrors :summary="passwordError" />

          <el-form label-position="top" @submit.prevent="handleChangePassword">
            <el-form-item label="原密码">
              <el-input
                v-model="passwordForm.currentPassword"
                type="password"
                show-password
                autocomplete="current-password"
                placeholder="请输入当前密码"
              />
            </el-form-item>

            <el-form-item label="新密码（8–64 位）">
              <el-input
                v-model="passwordForm.newPassword"
                type="password"
                show-password
                autocomplete="new-password"
                placeholder="请输入 8–64 位新密码"
              />
            </el-form-item>

            <el-form-item label="确认新密码">
              <el-input
                v-model="passwordForm.confirmPassword"
                type="password"
                show-password
                autocomplete="new-password"
                placeholder="请再次输入新密码"
              />
            </el-form-item>

            <el-button native-type="submit" :loading="passwordSaving">
              更新密码
            </el-button>
          </el-form>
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
  grid-template-columns: 1fr;
  gap: 1rem;
}

@media (min-width: 1024px) {
  .settings-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}
</style>
