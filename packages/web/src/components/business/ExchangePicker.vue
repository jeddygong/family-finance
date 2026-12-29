<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { MESSAGES, type HoldingType } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';
import { useUiStore } from '../../stores/ui';
import { exchangeName, exchangeOptions } from '../../views/holdings/exchanges';

const props = defineProps<{ type: HoldingType }>();
const exchange = defineModel<string>({ required: true });
const { locale, t } = useI18n();
const { currencyCode } = useMoney();
const ui = useUiStore();
const name = computed(() => exchangeName(exchange.value, locale.value, props.type));
const typing = ref(false);

// Start with all choices even when reopening a saved or custom market.
function suggest(query: string) {
  return exchangeOptions(props.type, currencyCode.value, typing.value ? query : '');
}

// A single-line input silently joins lines before the form can validate them.
function checkPaste(event: ClipboardEvent) {
  if (/[\r\n]/.test(event.clipboardData?.getData('text/plain').trim() ?? '')) {
    event.preventDefault();
    ui.showToast(MESSAGES.invalidExchange, 'error');
  }
}
</script>

<template>
  <el-autocomplete
    v-model="exchange"
    :placeholder="t('position.marketPlaceholder')"
    :fetch-suggestions="suggest"
    :debounce="0"
    clearable
    fit-input-width
    :spellcheck="false"
    autocapitalize="off"
    @paste="checkPaste"
    @focus="typing = false"
    @input="typing = true"
    @blur="exchange = exchange.trim()"
  >
    <template #suffix>
      <span v-if="name && name.toUpperCase() !== exchange.toUpperCase()" class="exchange-name" :title="name">
        {{ name }}
      </span>
      <ChevronDown :size="15" aria-hidden="true" />
    </template>
    <template #default="{ item }">
      <span class="exchange-option">
        <span>{{ item[locale] }}</span>
        <span class="mono">{{ item.value }}</span>
      </span>
    </template>
  </el-autocomplete>
</template>

<style scoped>
.exchange-name {
  max-width: min(32vw, 8rem);
  margin-right: 0.25rem;
  font-size: 12px;
  color: var(--color-muted);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.exchange-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  gap: 0.5rem;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
.exchange-option .mono { color: var(--color-muted); font-size: 12px; white-space: nowrap; }
</style>
