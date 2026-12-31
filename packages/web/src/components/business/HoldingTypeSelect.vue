<script setup lang="ts">
import { computed } from 'vue';
import { type CurrencyCode, type HoldingType } from '@family-finance/shared';
import { productTypes } from '../../views/holdings/holdingFilters';
import { holdingTypeLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';

const props = defineProps<{ savedCurrency?: CurrencyCode }>();
const type = defineModel<HoldingType>({ required: true });
const { currencyCode } = useMoney();
const options = computed(() => productTypes(currencyCode.value));
const otherForeignCurrency = computed(() => props.savedCurrency && props.savedCurrency !== currencyCode.value && props.savedCurrency !== 'USD');
</script>

<template>
  <el-select v-model="type" style="width: 100%">
    <el-option
      v-for="key in options"
      :key="key"
      :label="holdingTypeLabel(key)"
      :value="key"
      :disabled="key === 'usd_wealth' && !!otherForeignCurrency"
    />
  </el-select>
</template>
