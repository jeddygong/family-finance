<script setup lang="ts">
import { HOLDING_TYPES, type HoldingType } from '@family-finance/shared';
import { holdingTypeLabel } from '../../i18n/domain';

const type = defineModel<HoldingType>({ required: true });
</script>

<template>
  <el-select v-model="type" style="width: 100%">
    <el-option
      v-for="key in HOLDING_TYPES"
      :key="key"
      :label="holdingTypeLabel(key)"
      :value="key"
    />
  </el-select>
</template>
