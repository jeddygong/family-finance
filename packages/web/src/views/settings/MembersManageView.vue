<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ArrowLeft, Copy, KeyRound, Link2, Shield, Trash2, UserMinus } from 'lucide-vue-next';
import { ApiError } from '../../api/client';
import {
  createInviteLink,
  createResetPasswordLink,
  fetchActiveInvites,
  removeFamilyMember,
  revokeInviteLink,
  updateMemberRole,
  type ActiveInviteItem,
  type FamilyMember,
} from '../../api/family';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useUiStore } from '../../stores/ui';

const router = useRouter();
const auth = useAuthStore();
const dict = useDictionaryStore();
const ui = useUiStore();
const { t } = useI18n();

const loading = ref(true);
const creatingInvite = ref(false);
const invites = ref<ActiveInviteItem[]>([]);
const generatedUrl = ref('');
const generatedTitle = ref('');

async function loadAll() {
  loading.value = true;
  try {
    const [, inviteRes] = await Promise.all([dict.loadMembers(true), fetchActiveInvites()]);
    invites.value = inviteRes.items;
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.loadFailed'), 'error');
  } finally {
    loading.value = false;
  }
}

async function copyUrl(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    ui.showToast(t('members.copiedToast'), 'success');
  } catch {
    ui.showToast(t('members.copyFallbackToast'), 'info');
  }
}

async function handleCreateInvite() {
  creatingInvite.value = true;
  try {
    const res = await createInviteLink();
    generatedTitle.value = t('members.inviteCreatedTitle');
    generatedUrl.value = `${window.location.origin}/invite/${res.token}`;
    await loadAll();
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  } finally {
    creatingInvite.value = false;
  }
}

async function handleRevokeInvite(inviteId: string) {
  const confirmed = await ui.confirm({
    title: t('members.revokeTitle'),
    message: t('members.revokeMsg'),
    confirmLabel: t('members.revoke'),
    danger: true,
  });
  if (!confirmed) return;
  try {
    await revokeInviteLink(inviteId);
    ui.showToast(t('members.revokeSuccess'), 'success');
    await loadAll();
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  }
}

async function handleResetLink(member: FamilyMember) {
  try {
    const res = await createResetPasswordLink(member.id);
    generatedTitle.value = t('members.resetCreatedTitle', { name: member.nickname });
    generatedUrl.value = `${window.location.origin}/reset-password/${res.token}`;
    ui.showToast(t('members.resetCreatedToast'), 'success');
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  }
}

async function handleToggleRole(member: FamilyMember) {
  const nextRole = member.role === 'admin' ? 'member' : 'admin';
  const confirmed = await ui.confirm({
    title:
      nextRole === 'admin'
        ? t('members.promoteTitle', { name: member.nickname })
        : t('members.demoteTitle', { name: member.nickname }),
    message: nextRole === 'admin' ? t('members.promoteMsg') : t('members.demoteMsg'),
    confirmLabel: t('members.confirmChange'),
  });
  if (!confirmed) return;
  try {
    await updateMemberRole(member.id, nextRole);
    ui.showToast(t('members.roleUpdated'), 'success');
    await loadAll();
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  }
}

async function handleRemoveMember(member: FamilyMember) {
  const confirmed = await ui.confirm({
    title: t('members.removeTitle', { name: member.nickname }),
    message: t('members.removeMsg'),
    confirmLabel: t('members.confirmRemove'),
    danger: true,
  });
  if (!confirmed) return;
  try {
    await removeFamilyMember(member.id);
    ui.showToast(t('members.removeSuccess'), 'success');
    await loadAll();
  } catch (error) {
    ui.showToast(error instanceof ApiError ? error.message : t('common.operationFailed'), 'error');
  }
}

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <section class="stack-lg">
    <header class="page-header">
      <div class="row-wrap">
        <el-button text @click="router.push('/settings')">
          <ArrowLeft :size="16" :stroke-width="1.75" style="margin-right: 4px" />
          <span>{{ t('nav.settings') }}</span>
        </el-button>
        <div>
          <p class="eyebrow">{{ t('members.eyebrow') }}</p>
          <h1 class="page-title">{{ t('members.title') }}</h1>
        </div>
      </div>

      <el-button type="primary" :loading="creatingInvite" @click="handleCreateInvite">
        <Link2 :size="16" :stroke-width="1.75" style="margin-right: 6px" />
        <span>{{ t('members.createInvite') }}</span>
      </el-button>
    </header>

    <el-card v-if="generatedUrl" shadow="never" class="generated-card">
      <div class="stack-sm">
        <el-alert
          :title="generatedTitle"
          type="success"
          show-icon
          closable
          @close="generatedUrl = ''"
        />
        <el-input :model-value="generatedUrl" readonly class="mono">
          <template #append>
            <el-button @click="copyUrl(generatedUrl)">
              <Copy :size="14" :stroke-width="1.75" style="margin-right: 4px" />
              <span>{{ t('common.copy') }}</span>
            </el-button>
          </template>
        </el-input>
      </div>
    </el-card>

    <!-- Members list -->
    <el-card shadow="never">
      <template #header>
        <div class="row-between">
          <h2 class="section-title">{{ t('members.listTitle') }}</h2>
          <el-tag type="info" effect="plain" size="small" class="mono">
            {{ t('members.countUnit', { count: dict.members.length }) }}
          </el-tag>
        </div>
      </template>

      <el-skeleton v-if="loading && dict.members.length === 0" :rows="4" animated />

      <template v-else>
        <!-- Desktop Table -->
        <div class="desktop-only">
          <el-table :data="dict.members" style="width: 100%">
            <el-table-column :label="t('members.colMember')" min-width="200">
              <template #default="{ row }">
                <div class="member-cell">
                  <el-avatar :size="30" class="member-avatar">
                    {{ row.nickname.slice(0, 1) }}
                  </el-avatar>
                  <div class="member-info">
                    <div class="row-wrap">
                      <strong>{{ row.nickname }}</strong>
                      <el-tag v-if="row.id === auth.user?.id" type="primary" effect="light" size="small">
                        {{ t('members.meTag') }}
                      </el-tag>
                    </div>
                    <span class="field-hint mono">{{ row.email }}</span>
                  </div>
                </div>
              </template>
            </el-table-column>

            <el-table-column :label="t('members.colRoleStatus')" width="160">
              <template #default="{ row }">
                <div class="row-wrap">
                  <el-tag
                    :type="row.role === 'admin' ? 'primary' : 'info'"
                    effect="plain"
                    size="small"
                  >
                    {{ row.role === 'admin' ? t('settings.roleAdmin') : t('settings.roleMember') }}
                  </el-tag>
                  <el-tag v-if="row.status === 'removed'" type="danger" effect="light" size="small">
                    {{ t('members.removedTag') }}
                  </el-tag>
                </div>
              </template>
            </el-table-column>

            <el-table-column :label="t('common.actions')" align="right" min-width="300">
              <template #default="{ row }">
                <div v-if="row.status === 'active'" class="actions-cell">
                  <el-button size="small" plain @click="handleToggleRole(row as FamilyMember)">
                    <Shield :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                    <span>
                      {{ row.role === 'admin' ? t('members.makeMember') : t('members.makeAdmin') }}
                    </span>
                  </el-button>
                  <el-button size="small" plain @click="handleResetLink(row as FamilyMember)">
                    <KeyRound :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                    <span>{{ t('members.resetPassword') }}</span>
                  </el-button>
                  <el-button
                    v-if="row.id !== auth.user?.id"
                    size="small"
                    type="danger"
                    plain
                    @click="handleRemoveMember(row as FamilyMember)"
                  >
                    <UserMinus :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                    <span>{{ t('members.remove') }}</span>
                  </el-button>
                </div>
                <span v-else class="field-hint">{{ t('common.archived') }}</span>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- Mobile List -->
        <div class="mobile-only stack-sm">
          <div v-for="member in dict.members" :key="member.id" class="mobile-member-card">
            <div class="stack-xs">
              <div class="row-wrap">
                <strong>{{ member.nickname }}</strong>
                <el-tag v-if="member.id === auth.user?.id" type="primary" effect="light" size="small">
                  {{ t('members.meTag') }}
                </el-tag>
                <el-tag
                  :type="member.role === 'admin' ? 'primary' : 'info'"
                  effect="plain"
                  size="small"
                >
                  {{ member.role === 'admin' ? t('settings.roleAdmin') : t('settings.roleMember') }}
                </el-tag>
                <el-tag v-if="member.status === 'removed'" type="danger" effect="light" size="small">
                  {{ t('members.removedTag') }}
                </el-tag>
              </div>
              <span class="field-hint mono">{{ member.email }}</span>
            </div>

            <div v-if="member.status === 'active'" class="row-wrap">
              <el-button size="small" plain @click="handleToggleRole(member)">
                <Shield :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                <span>
                  {{ member.role === 'admin' ? t('members.makeMember') : t('members.makeAdmin') }}
                </span>
              </el-button>
              <el-button size="small" plain @click="handleResetLink(member)">
                <KeyRound :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                <span>{{ t('members.resetPassword') }}</span>
              </el-button>
              <el-button
                v-if="member.id !== auth.user?.id"
                size="small"
                type="danger"
                plain
                @click="handleRemoveMember(member)"
              >
                <UserMinus :size="13" :stroke-width="1.75" style="margin-right: 4px" />
                <span>{{ t('members.remove') }}</span>
              </el-button>
            </div>
          </div>
        </div>
      </template>
    </el-card>

    <!-- Active Invites -->
    <el-card shadow="never">
      <template #header>
        <div class="row-between">
          <h2 class="section-title">{{ t('members.invitesTitle') }}</h2>
          <el-tag type="info" effect="plain" size="small" class="mono">
            {{ t('members.invitesCount', { count: invites.length }) }}
          </el-tag>
        </div>
      </template>

      <el-empty v-if="invites.length === 0" :description="t('members.noInvites')" :image-size="56" />

      <el-table v-else :data="invites" style="width: 100%">
        <el-table-column :label="t('members.colInviteId')" min-width="150">
          <template #default="{ row }">
            <span class="mono">{{ t('members.invitePrefix', { id: row.id.slice(0, 8) }) }}</span>
          </template>
        </el-table-column>

        <el-table-column :label="t('members.colExpires')" min-width="180">
          <template #default="{ row }">
            <span class="field-hint mono">
              {{ row.expiresAt.slice(0, 19).replace('T', ' ') }} UTC
            </span>
          </template>
        </el-table-column>

        <el-table-column :label="t('common.actions')" align="right" width="110">
          <template #default="{ row }">
            <el-button type="danger" plain size="small" @click="handleRevokeInvite(row.id)">
              <Trash2 :size="13" :stroke-width="1.75" style="margin-right: 4px" />
              <span>{{ t('members.revoke') }}</span>
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
  </section>
</template>

<style scoped>
.generated-card {
  border-color: var(--color-border-strong) !important;
  background: var(--color-accent-soft);
}

.member-cell {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}

.member-avatar {
  background: var(--color-surface-low);
  color: var(--color-accent);
  font-weight: 700;
  flex-shrink: 0;
}

.member-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.actions-cell {
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.4rem;
}

.mobile-member-card {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.85rem;
  border-radius: var(--radius-md);
  background: var(--color-surface-low);
  border: 1px solid var(--color-border);
}

.stack-xs {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
</style>
