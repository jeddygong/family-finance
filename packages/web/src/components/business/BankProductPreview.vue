<script setup lang="ts">
import type { BankProductSnapshot } from '@family-finance/shared';
import { useI18n } from '../../i18n';

defineProps<{ product: BankProductSnapshot; saved?: boolean }>();
const { t } = useI18n();
</script>

<template>
  <section class="bank-preview" :role="saved ? undefined : 'status'">
    <span v-if="saved" class="official-name">{{ t('bankForm.officialName') }}</span>
    <strong class="bank-title">{{ product.name }}</strong>
    <div class="row-wrap prices">
      <span>
        {{ t('quotes.nav') }}
        <template v-if="saved && !product.unitPrice">{{ t('bankForm.unreported') }}</template>
        <b v-else class="mono">{{ product.unitPrice ?? '—' }} {{ product.currency }}</b>
      </span>
      <span v-if="product.date">{{ t('quotes.navDate') }} <time class="mono">{{ product.date }}</time></span>
    </div>
    <dl class="bank-details">
      <div v-if="saved" class="wide">
        <dt>{{ t('bankSales.bankCode') }}</dt>
        <dd>{{ t(`bankForm.${product.bank}`) }} · <span class="mono">{{ product.salesCode }}</span></dd>
      </div>
      <div class="wide"><dt>{{ t('bankSales.registration') }}</dt><dd class="mono">{{ product.prodRegCode || t('bankForm.unreported') }}</dd></div>
      <div class="wide"><dt>{{ t('bankForm.issuer') }}</dt><dd>{{ product.issuer || t('bankForm.unreported') }}</dd></div>
      <div v-if="saved" class="wide"><dt>{{ t('bankForm.currency') }}</dt><dd class="mono">{{ product.currency }}</dd></div>
      <div><dt>{{ t('bankForm.risk') }}</dt><dd>{{ product.risk || t('bankForm.unreported') }}</dd></div>
      <div><dt>{{ t('bankForm.style') }}</dt><dd>{{ product.style || t('bankForm.unreported') }}</dd></div>
      <div v-if="product.subShareCode" class="wide">
        <dt>{{ t('wealth.share') }}</dt><dd class="mono">{{ product.subShareCode }}</dd>
      </div>
      <div class="wide">
        <dt>{{ t('bankForm.shares') }}</dt>
        <dd v-if="product.subShareCodes.length" class="classes mono">
          <span v-for="item in product.subShareCodes" :key="item" :class="{ selected: item === product.subShareCode }">{{ item }}</span>
        </dd>
        <dd v-else>{{ t('bankForm.unreported') }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.bank-preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.45rem;
  margin: -0.35rem 0 0.45rem;
  padding: 0.75rem 0.9rem;
  color: var(--color-ink-variant);
  background: var(--color-surface-low);
  border-radius: var(--radius-control);
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.55;
}
.bank-title { color: var(--color-ink); font-size: 14px; }
.prices { gap: 0.25rem 1rem; }
.prices b { color: var(--color-accent); font-size: 15px; }
.bank-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.3rem 0.8rem;
  margin: 0;
  padding-top: 0.5rem;
  border-top: 1px solid var(--color-divider);
}
.bank-details > div { display: flex; flex-wrap: wrap; gap: 0.15rem 0.6rem; }
.wide { grid-column: 1 / -1; }
dt, .official-name { color: var(--color-muted); }
dd { min-width: 0; margin: 0; }
.classes { display: flex; flex: 1 1 12rem; flex-wrap: wrap; gap: 0.2rem 0.7rem; }
.selected { color: var(--color-accent); font-weight: 600; }
@media (max-width: 480px) {
  .bank-details { grid-template-columns: minmax(0, 1fr); }
}
</style>
