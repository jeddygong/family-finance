<script setup lang="ts">
import type { FieldError } from '@family-finance/shared';
import { localizeMessage } from '../../i18n/domain';

defineProps<{
  summary?: string;
  errors?: ReadonlyArray<FieldError>;
}>();
</script>

<template>
  <el-alert
    v-if="summary || (errors && errors.length > 0)"
    type="error"
    show-icon
    :closable="false"
    :title="localizeMessage(summary || errors?.[0]?.message || '')"
  >
    <template v-if="errors && errors.length > 1" #default>
      <ul class="error-list">
        <li v-for="(err, idx) in errors" :key="`${err.field}-${idx}`">
          {{ localizeMessage(err.message) }}
        </li>
      </ul>
    </template>
  </el-alert>
</template>

<style scoped>
.error-list {
  margin: 0.35rem 0 0;
  padding-left: 1.1rem;
  font-size: 12px;
}
</style>
