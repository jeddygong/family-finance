<script setup lang="ts">
import type { FamilyMember } from '../../api/family';

defineProps<{
  members: ReadonlyArray<FamilyMember>;
  modelValue: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();
</script>

<template>
  <div class="member-filter" role="group" aria-label="按成员筛选">
    <el-check-tag :checked="modelValue === ''" @change="emit('update:modelValue', '')">
      全部成员
    </el-check-tag>
    <el-check-tag
      v-for="member in members"
      :key="member.id"
      :checked="modelValue === member.id"
      @change="emit('update:modelValue', member.id)"
    >
      {{ member.nickname }}{{ member.status === 'removed' ? '（已移出）' : '' }}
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
