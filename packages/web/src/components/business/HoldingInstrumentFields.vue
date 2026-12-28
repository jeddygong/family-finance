<script setup lang="ts">
import { useI18n } from '../../i18n';

const symbol = defineModel<string>('symbol', { required: true });
const exchange = defineModel<string>('exchange', { required: true });
const { t } = useI18n();
</script>

<template>
  <div class="form-grid form-grid-2 instrument-fields">
    <el-form-item :label="t('position.symbol')">
      <el-input v-model="symbol" clearable maxlength="32" placeholder="VOO" />
    </el-form-item>
    <el-form-item :label="t('position.market')">
      <el-input v-model="exchange" clearable maxlength="32" placeholder="NYSE Arca" />
    </el-form-item>
  </div>
</template>

<style scoped>
.instrument-fields {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
</style>
