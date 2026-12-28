<script setup lang="ts">
import { ref } from 'vue';
import { Plus } from 'lucide-vue-next';
import { institutionNameSchema, MAX_INSTITUTION_NAME_LENGTH } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { createInstitution } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useUiStore } from '../../stores/ui';
import FieldErrors from '../common/FieldErrors.vue';

defineProps<{ firstHolding?: boolean }>();
const emit = defineEmits<{ created: [id: string] }>();
const { t } = useI18n();
const auth = useAuthStore();
const dict = useDictionaryStore();
const modals = useModalsStore();
const ui = useUiStore();
const name = ref('');
const submitting = ref(false);
const errorSummary = ref('');

async function handleCreate() {
  if (submitting.value) return;
  errorSummary.value = '';
  const parsed = institutionNameSchema.safeParse(name.value);
  if (!parsed.success) {
    errorSummary.value = parsed.error.issues[0]?.message ?? t('institutions.invalidName');
    return;
  }

  submitting.value = true;
  try {
    const { institution } = await createInstitution({ name: parsed.data });
    name.value = '';
    // The first institution switches the parent back to the holding form.
    emit('created', institution.id);
    await dict.loadInstitutions(true);
    ui.showToast(t('institutions.createdToast'), 'success');
  } catch (error) {
    errorSummary.value = error instanceof ApiError ? error.message : t('common.operationFailed');
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div v-if="auth.isAdmin" class="stack-md">
    <div v-if="firstHolding" class="row-wrap">
      <span>{{ t('holdingCreate.needInstitution') }}</span>
      <RouterLink to="/settings/institutions" @click="modals.closeHoldingCreate()">
        {{ t('holdings.manageInstitutions') }}
      </RouterLink>
    </div>
    <FieldErrors :summary="errorSummary" />
    <form class="add-row" @submit.prevent="handleCreate">
      <el-input
        v-model="name"
        :aria-label="t('institutions.colName')"
        :placeholder="t('institutions.namePlaceholder')"
        :maxlength="MAX_INSTITUTION_NAME_LENGTH"
        show-word-limit
        clearable
      />
      <el-button type="primary" native-type="submit" :loading="submitting">
        <Plus :size="15" :stroke-width="2" style="margin-right: 4px" />
        {{ t('common.add') }}
      </el-button>
    </form>
  </div>
  <p v-else>{{ t('holdingCreate.askAdmin') }}</p>
</template>

<style scoped>
.add-row {
  display: flex;
  gap: 0.6rem;
}

a {
  color: var(--color-accent);
  text-decoration: underline;
}
</style>
