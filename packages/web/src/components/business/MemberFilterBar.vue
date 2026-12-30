<script setup lang="ts">
import type { FamilyMember } from '../../api/family';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';

defineProps<{
  members: ReadonlyArray<FamilyMember>;
  modelValue: string;
  label?: string;
  hint?: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="member-filter" role="group" :aria-label="label || t('ledger.filterByMember')">
    <span v-if="label" class="filter-label">{{ label }}</span>
    <el-check-tag :checked="modelValue === ''" @change="emit('update:modelValue', '')">
      {{ t('ledger.allMembers') }}
    </el-check-tag>
    <el-check-tag
      v-for="member in members"
      :key="member.id"
      :checked="modelValue === member.id"
      @change="emit('update:modelValue', member.id)"
    >
      {{ demoAwareLabel(member.nickname)
      }}{{ member.status === 'removed' ? t('common.removedSuffix') : '' }}
    </el-check-tag>
    <span v-if="hint" class="field-hint">{{ hint }}</span>
  </div>
</template>

<style scoped>
.member-filter {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}
.filter-label {
  color: var(--color-ink-variant);
  font-size: 13px;
  font-weight: 600;
  margin-right: 0.25rem;
}
.member-filter .el-check-tag {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
