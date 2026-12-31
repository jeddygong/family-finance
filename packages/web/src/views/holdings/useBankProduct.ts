import { computed, ref, watch } from 'vue';
import {
  isBankSalesCode, isWealthType, mergeBankProduct, type BankPreview, type BankProvider, type CurrencyCode,
} from '@family-finance/shared';
import type { EnrichedHolding } from '../../api/holdings';
import { ApiError } from '../../api/client';
import { previewBankProduct } from '../../api/market';

export type SavedBankLink = Pick<EnrichedHolding, 'type' | 'institutionId' | 'salesCode' | 'bankProvider' | 'bankProduct'>;

interface BankInput {
  readonly institutionId: string;
  readonly salesCode: string;
  readonly bank?: BankProvider;
  readonly available: boolean;
  readonly existing?: SavedBankLink;
  readonly currency: CurrencyCode;
}

// Bank codes and ChinaWealth registrations have different scopes. An existing
// holding only opts in to a bank lookup after an edit or an explicit request.
export function useBankProduct(input: BankInput) {
  const choice = ref<'bank' | 'manual'>();
  const attempt = ref(0);
  const refreshingShares = ref(false);
  const response = ref<BankPreview>();
  const unchanged = computed(() => !!input.existing && isWealthType(input.existing.type) &&
    input.institutionId === input.existing.institutionId && input.salesCode === (input.existing.salesCode ?? ''));
  const savedBank = computed(() => unchanged.value ? input.existing?.bankProvider : undefined);
  const required = computed(() => !!input.bank && !(unchanged.value && !input.salesCode));
  const invalid = computed(() => !!input.salesCode && !isBankSalesCode(input.salesCode));
  const direct = computed(() => !!input.bank && input.available &&
    (choice.value === 'bank' || (!choice.value && (!unchanged.value || savedBank.value === input.bank))));
  const enabled = computed(() => direct.value && !!input.institutionId && !!input.salesCode && !invalid.value);
  watch(() => input.institutionId, () => { choice.value = undefined; }, { flush: 'sync' });

  watch([enabled, () => input.institutionId, () => input.salesCode, () => input.bank, attempt],
    ([active, institutionId, salesCode, bank, currentAttempt], previous, cleanUp) => {
      // A registry retry must not clear the bank's verified NAV or overwrite a
      // price the user is already applying. An identity change always resets it.
      const retained = response.value?.ok && response.value.shareLookupFailed &&
        previous[4] !== currentAttempt ? response.value : undefined;
      refreshingShares.value = !!retained;
      response.value = retained;
      if (!active || !bank) return;
      const controller = new AbortController();
      const { signal } = controller;
      const timer = setTimeout(async () => {
        try {
          const data = await previewBankProduct(institutionId, salesCode, signal);
          if (signal.aborted) return;
          if (retained) {
            if (data.ok && !data.shareLookupFailed && data.bank === bank && data.salesCode === salesCode &&
              data.currency === retained.currency && data.prodRegCode === retained.prodRegCode && data.subShareCodes.length) {
              retained.subShareCodes = data.subShareCodes;
              retained.subShareCode = data.subShareCode;
              retained.previewId = data.previewId;
              retained.shareLookupFailed = false;
            }
            return;
          }
          response.value = data.ok && (data.bank !== bank || data.salesCode !== salesCode)
            ? { ok: false, error: 'invalid_symbol' } : { ...data };
        } catch (error) {
          if (!retained && !signal.aborted) response.value = {
            ok: false, error: error instanceof ApiError && error.status === 429 ? 'quota' : 'unavailable',
          };
        } finally {
          if (!signal.aborted) refreshingShares.value = false;
        }
      }, 550);
      cleanUp(() => { clearTimeout(timer); controller.abort(); });
    }, { immediate: true, flush: 'sync' });

  const product = computed(() => response.value?.ok ? response.value : undefined);
  const issue = computed(() => response.value && !response.value.ok ? response.value.error : undefined);
  const currencyConflict = computed(() => !!product.value && input.currency !== product.value.currency);
  const previewId = computed(() => enabled.value && !currencyConflict.value ? product.value?.previewId : undefined);
  // A saved snapshot is display-only. Only a live response can supply a new
  // quote, suggest a name/currency or authorize saving refreshed product data.
  const displayProduct = computed(() => {
    const saved = input.existing?.bankProduct;
    if (!saved || choice.value === 'manual' || savedBank.value !== saved.bank ||
      (input.bank && input.bank !== saved.bank) || input.salesCode !== saved.salesCode ||
      input.currency !== saved.currency) return product.value;
    return product.value ? mergeBankProduct(saved, product.value) : saved;
  });
  const loading = computed(() => enabled.value && !response.value);
  const provider = computed(() => {
    if (choice.value === 'manual') return null;
    if (direct.value && product.value && !currencyConflict.value) return product.value.bank;
    return savedBank.value ?? null;
  });
  const pending = computed(() => invalid.value || (required.value && !input.salesCode) ||
    loading.value || currencyConflict.value || (!!issue.value && !savedBank.value));
  const quote = computed(() => {
    const p = product.value;
    if (currencyConflict.value || !p?.unitPrice || !p.date) return;
    return { ok: true as const, symbol: p.salesCode, name: p.name, unitPrice: p.unitPrice, date: p.date, usdCnyRate: p.usdCnyRate };
  });

  return {
    direct, required, invalid, product, displayProduct, previewId, provider, issue, currencyConflict,
    loading, refreshingShares, pending, quote,
    lookup: () => { choice.value = 'bank'; attempt.value++; },
    useManual: () => { choice.value = 'manual'; },
  };
}
