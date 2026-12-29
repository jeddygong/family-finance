<script setup lang="ts">
import { computed } from 'vue';
import type { HoldingType } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { unitLabel } from '../../i18n/domain';

const props = defineProps<{ type: HoldingType }>();
const units = defineModel<boolean>({ required: true });
const { t } = useI18n();
const choices = computed(() => [
  { label: t('position.valueMode'), value: false },
  { label: unitLabel(props.type, 'unitMode'), value: true },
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
