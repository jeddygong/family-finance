<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import type { LinkedHolding } from '@family-finance/shared';
import AmountText from '../../components/common/AmountText.vue';
import { useI18n } from '../../i18n';
import { demoAwareLabel, institutionLabel } from '../../i18n/domain';
import { useMoney } from '../../i18n/money';

const props = defineProps<{ items: LinkedHolding[]; balanceCents: number }>();
const { t } = useI18n();
const { formatMoney } = useMoney();
const expanded = ref(false);
const previewCount = 2;
const visible = computed(() => expanded.value ? props.items : props.items.slice(0, previewCount));
const marketCents = computed(() => props.items.reduce((sum, item) => sum + item.marketCents, 0));
</script>

<template>
  <section class="card stack-sm linked">
    <header class="row-between">
      <h2 class="accent-bar-title">{{ t('accounts.linked') }}</h2>
      <div class="totals">
        <div class="stack-xs">
          <span class="field-hint">{{ t('accounts.linkedValue') }}</span>
          <strong class="mono">{{ formatMoney(marketCents) }}</strong>
        </div>
        <div class="stack-xs">
          <span class="field-hint">{{ t('accounts.combinedValue') }}</span>
          <strong class="mono">{{ formatMoney(balanceCents + marketCents) }}</strong>
        </div>
      </div>
    </header>
    <span class="field-hint">{{ t('accounts.linkedHint') }}</span>
    <div>
      <RouterLink
        v-for="item in visible" :key="item.id" class="product"
        :to="{ name: 'holding-detail', params: { id: item.id } }"
      >
        <div class="stack-xs">
          <strong>{{ demoAwareLabel(item.name) }}</strong>
          <span class="field-hint">{{ institutionLabel(item.institutionName) }}</span>
        </div>
        <div class="stack-xs value">
          <span class="field-hint">{{ t('holdings.colMarket') }}</span>
          <strong class="mono">{{ formatMoney(item.marketCents) }}</strong>
        </div>
        <div class="stack-xs gain">
          <span class="field-hint">{{ t('holdings.colGain') }}</span>
          <AmountText :cents="item.cumulativeGainCents" mode="holding-gain" />
        </div>
        <ChevronRight class="chevron" :size="16" />
      </RouterLink>
    </div>
    <button
      v-if="items.length > previewCount" class="btn btn-ghost btn-sm" :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? t('accounts.collapseHoldings') : t('accounts.showHoldings', { count: items.length }) }}
    </button>
  </section>
</template>

<style scoped>
.linked { container-type: inline-size; overflow-wrap: anywhere; }
header { flex-wrap: wrap; }
.totals {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.5rem;
  text-align: right;
  font-size: 16px;
}
.product {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr)) auto;
  gap: 0.5rem 1rem;
  border-top: 1px solid var(--color-divider);
  padding: 0.8rem 0;
}
.product:last-child { padding-bottom: 0; }
.product:hover, .product:focus-visible { color: var(--color-accent); }
.value, .gain { text-align: right; }
.chevron { color: var(--color-placeholder); }
@container (max-width: 540px) {
  .totals { width: 100%; justify-content: space-between; text-align: left; font-size: 14px; }
  .product { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.45rem; }
  .product > :first-child { grid-column: 1 / -1; grid-row: 1; padding-right: 1.5rem; }
  .chevron { grid-column: 2; grid-row: 1; justify-self: end; }
  .value { text-align: left; }
}
</style>
