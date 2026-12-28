<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from '../../i18n';

const units = defineModel<boolean>({ required: true });
const { t } = useI18n();
const choices = computed(() => [
  { label: t('position.valueMode'), value: false },
  { label: t('position.unitMode'), value: true },
]);
</script>

<template>
  <el-form-item :label="t('position.method')">
    <el-segmented
      v-model="units"
      :options="choices"
      :aria-label="t('position.method')"
      style="width: 100%"
      block
    />
  </el-form-item>
</template>
