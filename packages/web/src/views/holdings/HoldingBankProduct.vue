<script setup lang="ts">
import { ref } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import type { BankProductSnapshot } from '@family-finance/shared';
import AppDialog from '../../components/common/AppDialog.vue';
import BankProductPreview from '../../components/business/BankProductPreview.vue';
import { useI18n } from '../../i18n';
import { demoAwareLabel } from '../../i18n/domain';

defineProps<{ product: BankProductSnapshot; holdingName?: string }>();
const { t } = useI18n();
const open = ref(false);
</script>

<template>
  <button
    type="button" class="product-link" aria-haspopup="dialog"
    :aria-label="`${t('bankForm.details')} · ${product.salesCode}`"
    @click.stop="open = true"
  >
    {{ t('bankForm.details') }}<ChevronRight :size="14" aria-hidden="true" />
  </button>
  <AppDialog
    v-if="open" :model-value="true" :title="t('bankForm.details')"
    width="540px" align-center append-to-body class="responsive-dialog holding-dialog"
    @closed="open = false"
  >
    <p v-if="holdingName && holdingName !== product.name" class="holding-name">
      {{ t('bankForm.holdingName') }} <strong>{{ demoAwareLabel(holdingName) }}</strong>
    </p>
    <BankProductPreview :product="product" saved />
    <p v-if="product.unitPrice" class="field-hint">{{ t('bankForm.savedHint') }}</p>
  </AppDialog>
</template>

<style scoped>
.product-link {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  max-width: 100%;
  min-height: 24px;
  padding: 0;
  border: 0;
  color: var(--color-accent);
  background: none;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.45;
  cursor: pointer;
}
.product-link:hover { text-decoration: underline; }
.product-link svg { flex-shrink: 0; }
.holding-name { margin: 0 0 1rem; color: var(--color-muted); overflow-wrap: anywhere; }
.holding-name strong { color: var(--color-ink); }
.bank-preview { margin-top: 0; }
@media (max-width: 1023px) {
  .product-link { min-height: 36px; font-size: 13px; }
}
</style>
