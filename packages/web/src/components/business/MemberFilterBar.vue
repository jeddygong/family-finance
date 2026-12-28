<script setup lang="ts">
import type { FamilyMember } from '../../api/family';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';

defineProps<{
  members: ReadonlyArray<FamilyMember>;
  modelValue: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="member-filter" role="group" :aria-label="t('ledger.filterByMember')">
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
  </div>
</template>

<style scoped>
.member-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
</style>
