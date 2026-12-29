<script setup lang="ts">
import { computed } from 'vue';
import { HOLDING_TYPES, type HoldingType } from '@family-finance/shared';
import { holdingTypeLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';

const props = defineProps<{ editing?: boolean }>();
const type = defineModel<HoldingType>({ required: true });
const { currencyCode } = useMoney();
const options = computed(() => HOLDING_TYPES.filter(key => {
  if (props.editing) return (type.value === 'usd_wealth') === (key === 'usd_wealth');
  return key !== 'usd_wealth' || currencyCode.value === 'CNY';
}));
</script>

<template>
  <el-select v-model="type" style="width: 100%" :disabled="options.length === 1">
    <el-option
      v-for="key in options"
      :key="key"
      :label="holdingTypeLabel(key)"
      :value="key"
    />
  </el-select>
</template>
