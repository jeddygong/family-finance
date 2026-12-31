<script setup lang="ts">
import { computed, ref, toRef } from 'vue';
import { isBankSalesCode } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useBankSales } from '../../views/holdings/useBankSales';
import NavPreviewPanel from './NavPreviewPanel.vue';

const props = defineProps<{ enabled: boolean; institutionId: string; currency: 'CNY' | 'USD' }>();
const salesCode = defineModel<string>('salesCode', { required: true });
const registration = defineModel<string>('registration', { required: true });
const symbol = defineModel<string>('symbol', { required: true });
const { t } = useI18n();
const {
  link, state, invalid, matches, retry, conflicts, verify, mismatch, verified, saved, pending,
  canRemember, remember, rememberBankMapping, lookup,
} = useBankSales(toRef(props, 'institutionId'), salesCode, registration, symbol, toRef(props, 'enabled'), toRef(props, 'currency'));
const { valid, result, product, selected, loading, unchanged, pending: linkPending } = link;
const showRegistration = computed(() => props.enabled || !!registration.value);
const canMoveCode = computed(() => !registration.value && !salesCode.value && isBankSalesCode(symbol.value.trim().toUpperCase()));
function moveCode() {
  salesCode.value = symbol.value.trim().toUpperCase();
  symbol.value = '';
}
const panel = ref<InstanceType<typeof NavPreviewPanel>>();
const error = computed(() => {
  if (registration.value && !valid.value) return t('wealth.invalidCode');
  if (result.value && !result.value.ok) {
    return result.value.error === 'disabled' ? t('quotes.noSource') : t(`market.error.${result.value.error}`);
  }
  return '';
});
defineExpose({
  rememberBankMapping,
  pending: computed(() => pending.value || !!panel.value?.pending),
  name: computed(() => product.value?.name),
  quote: computed(() => selected.value && selected.value === panel.value?.quote?.symbol
    ? panel.value.quote : undefined),
});
</script>

<template>
  <div class="wealth-fields" :class="{ 'manual-fields': !showRegistration }">
    <el-form-item :label="t('bankSales.label')" :error="invalid ? t('bankSales.invalid') : ''">
      <el-input
        :model-value="salesCode"
        clearable
        class="mono"
        :placeholder="t('bankSales.placeholder')"
        @update:model-value="salesCode = $event.trim().toUpperCase()"
      />
      <el-button v-if="canMoveCode" class="move-code" link type="primary" @click="moveCode">
        {{ t('bankSales.move') }}
      </el-button>
    </el-form-item>
    <div v-if="enabled && !invalid" class="field-hint sales-feedback" role="status">
      <span v-if="state === 'idle'">{{ t('bankSales.hint') }}</span>
      <span v-else-if="state === 'loading'">{{ t('bankSales.loading') }}</span>
      <div v-else-if="state === 'failed'" class="row-wrap">
        {{ t('bankSales.failed') }}
        <el-button link type="primary" @click="retry++">{{ t('quotes.retry') }}</el-button>
      </div>
      <span v-else-if="verified">{{ t('bankSales.verified') }}</span>
      <span v-else-if="saved && !linkPending">{{ t('bankSales.saved') }}</span>
      <span v-else-if="canRemember">{{ t(matches.length ? 'bankSales.different' : 'bankSales.holdingOnly') }}</span>
      <span v-else-if="!matches.length">{{ t('bankSales.empty') }}</span>
      <template v-else>
        <span>{{ t('bankSales.found') }}</span>
        <div class="matches">
          <div v-for="item in matches" :key="item.id" class="row-between match">
            <div>
              <strong>{{ item.name }}</strong>
              <div class="row-wrap">
                <span>{{ t('bankSales.registration') }} <b class="mono">{{ item.chinaWealthRegCode }}</b></span>
                <span>{{ t('wealth.share') }} <b class="mono">{{ item.symbol }}</b></span>
              </div>
            </div>
            <el-button type="primary" plain :disabled="loading || conflicts(item)" @click="verify(item)">
              {{ t('bankSales.apply') }}
            </el-button>
          </div>
        </div>
        <span v-if="matches.some(conflicts)">{{ t('bankSales.conflict') }}</span>
      </template>
    </div>
    <div class="form-grid" :class="{ 'form-grid-2': showRegistration }">
      <el-form-item v-if="showRegistration" :label="t('wealth.registration')" :error="error">
        <div class="lookup-row">
          <el-input
            :model-value="registration"
            :readonly="!enabled"
            clearable
            class="mono"
            placeholder="Z7001626000529"
            @update:model-value="registration = $event.trim().toUpperCase()"
            @keydown.enter.stop.prevent="lookup()"
          />
          <el-button v-if="enabled" type="primary" plain :loading="loading" :disabled="!valid" @click="lookup()">
            {{ t('wealth.lookup') }}
          </el-button>
        </div>
      </el-form-item>
      <el-form-item
        :label="t(product || unchanged ? 'wealth.share' : showRegistration ? 'bankSales.share' : 'position.productCode')"
        :required="!!product"
      >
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
    <div v-if="showRegistration" class="field-hint link-hint" role="status">
      <span v-if="mismatch">{{ t('bankSales.mismatch') }}</span>
      <span v-if="product && !selected">{{ product.name }} · {{ t('wealth.chooseHint') }}</span>
      <span v-else-if="!enabled">{{ t('quotes.noSource') }}</span>
      <span v-else-if="linkPending || !registration">{{ t('wealth.lookupHint') }}</span>
      <el-button v-if="registration" link type="primary" @click="registration = ''">
        {{ t('wealth.unlink') }}
      </el-button>
    </div>
    <el-checkbox v-if="canRemember" v-model="remember" class="confirm-link">
      {{ t('bankSales.confirm') }}
    </el-checkbox>
    <NavPreviewPanel
      v-if="selected && enabled"
      ref="panel"
      provider="chinawealth"
      :currency="currency"
      :registration="registration"
      :symbol="selected"
    />
  </div>
</template>

<style scoped>
.wealth-fields { overflow-wrap: anywhere; }
.sales-feedback { display: grid; gap: 0.5rem; margin: -0.45rem 0 1rem; }
.matches { display: grid; gap: 0.35rem; max-height: 15rem; overflow: auto; }
.match { flex-wrap: wrap; padding: 0.65rem; background: var(--color-surface-low); border-radius: var(--radius-control); }
.match > div { flex: 1 1 18rem; min-width: 0; }
.match .row-wrap { gap: 0.2rem 1rem; }
.match strong { color: var(--color-ink); font-size: 13px; }
.confirm-link { height: auto; margin: 0 0 1rem; white-space: normal; }
.confirm-link :deep(.el-checkbox__label) { white-space: normal; line-height: 1.5; }
.move-code { white-space: normal; margin-top: 0.25rem; }
.form-grid { row-gap: 0; grid-template-columns: minmax(0, 1fr); }
.lookup-row { width: 100%; display: flex; gap: 0.4rem; }
.lookup-row .el-input { min-width: 0; }
.wealth-fields :deep(.el-form-item__error) { position: static; }
.link-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: -0.45rem 0 1rem; }
@media (min-width: 768px) {
  .manual-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 0.9rem; }
  .form-grid-2 { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
}
</style>
