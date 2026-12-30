<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { useI18n } from '../../i18n';
import { useChinaWealthLink } from '../../views/holdings/useChinaWealthLink';
import NavPreviewPanel from './NavPreviewPanel.vue';

const props = defineProps<{ enabled: boolean }>();
const registration = defineModel<string>('registration', { required: true });
const symbol = defineModel<string>('symbol', { required: true });
const { t } = useI18n();
const { valid, result, product, selected, loading, pending, unchanged, lookup } =
  useChinaWealthLink(registration, symbol, toRef(props, 'enabled'));
const panel = ref<InstanceType<typeof NavPreviewPanel>>();
const error = computed(() => {
  if (registration.value && !valid.value) return t('wealth.invalidCode');
  if (result.value && !result.value.ok) {
    return result.value.error === 'disabled' ? t('quotes.noSource') : t(`market.error.${result.value.error}`);
  }
  return '';
});
defineExpose({
  pending: computed(() => pending.value || !!panel.value?.pending),
  name: computed(() => product.value?.name),
  quote: computed(() => selected.value && selected.value === panel.value?.quote?.symbol
    ? panel.value.quote : undefined),
});
</script>

<template>
  <div class="wealth-fields">
    <div class="form-grid form-grid-2">
      <el-form-item :label="t('wealth.registration')" :error="error">
        <div class="lookup-row">
          <el-input
            :model-value="registration"
            :readonly="!enabled"
            clearable
            class="mono"
            placeholder="Z7001626000529"
            @update:model-value="registration = $event.trim().toUpperCase()"
            @keydown.enter.stop.prevent="lookup"
          />
          <el-button v-if="enabled" type="primary" plain :loading="loading" :disabled="!valid" @click="lookup">
            {{ t('wealth.lookup') }}
          </el-button>
        </div>
      </el-form-item>
      <el-form-item :label="t(product || unchanged ? 'wealth.share' : 'position.productCode')" :required="!!product">
        <el-select
          v-if="product"
          :model-value="selected"
          :placeholder="t('wealth.choose')"
          @update:model-value="symbol = $event"
        >
          <el-option v-for="code in product.subShareCodes" :key="code" :label="code" :value="code" />
        </el-select>
        <el-input v-else v-model="symbol" :readonly="unchanged" maxlength="32" clearable :placeholder="t('position.codePlaceholder')" />
      </el-form-item>
    </div>
    <div class="field-hint link-hint" role="status">
      <span v-if="product && !selected">{{ product.name }} · {{ t('wealth.chooseHint') }}</span>
      <span v-else-if="!enabled">{{ t('quotes.noSource') }}</span>
      <span v-else-if="pending || !registration">{{ t('wealth.lookupHint') }}</span>
      <el-button v-if="registration" link type="primary" @click="registration = ''">
        {{ t('wealth.unlink') }}
      </el-button>
    </div>
    <NavPreviewPanel
      v-if="selected && enabled"
      ref="panel"
      provider="chinawealth"
      :registration="registration"
      :symbol="selected"
    />
  </div>
</template>

<style scoped>
.wealth-fields { overflow-wrap: anywhere; }
.form-grid { row-gap: 0; grid-template-columns: minmax(0, 1fr); }
.lookup-row { width: 100%; display: flex; gap: 0.4rem; }
.lookup-row .el-input { min-width: 0; }
.wealth-fields :deep(.el-form-item__error) { position: static; }
.link-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: -0.45rem 0 1rem; }
@media (min-width: 768px) {
  .form-grid { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
}
</style>
