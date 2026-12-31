import { computed, onScopeDispose, ref, watch, type Ref } from 'vue';
import { isChinaWealthRegCode, isChinaWealthShareCode, type ChinaWealthPreview } from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { previewChinaWealth } from '../../api/market';

// A registration may cover several classes. Only an explicit lookup can link
// a previously manual product, even when its old code looks like a registration.
export function useChinaWealthLink(
  registration: Ref<string>, symbol: Ref<string>, enabled: Ref<boolean>,
  currency: Readonly<Ref<'CNY' | 'USD'>> = ref('CNY' as const),
) {
  const initial = { registration: registration.value, symbol: symbol.value, currency: currency.value };
  const result = ref<ChinaWealthPreview>();
  const loading = ref(false);
  const valid = computed(() => isChinaWealthRegCode(registration.value));
  const product = computed(() => result.value?.ok && result.value.prodRegCode === registration.value
    ? result.value : undefined);
  const selected = computed(() => product.value?.subShareCodes.includes(symbol.value) ? symbol.value : '');
  const unchanged = computed(() => !!initial.registration && registration.value === initial.registration &&
    symbol.value === initial.symbol && currency.value === initial.currency);
  const pending = computed(() => loading.value || (!!registration.value &&
    (product.value ? !selected.value : !unchanged.value)));

  let generation = 0;
  const reset = () => {
    generation++;
    loading.value = false;
    result.value = undefined;
  };
  watch([registration, enabled, currency], reset, { flush: 'sync' });
  onScopeDispose(reset);

  async function lookup(requestedShare?: string) {
    if (!enabled.value || !valid.value || loading.value) return;
    reset();
    const request = generation;
    loading.value = true;
    try {
      const response = await previewChinaWealth(registration.value, currency.value);
      if (request !== generation) return;
      if (response.ok) {
        if (response.prodRegCode !== registration.value || !response.subShareCodes.length ||
            !response.subShareCodes.every(isChinaWealthShareCode)) {
          result.value = { ok: false, error: 'invalid_data' };
          return;
        }
        // A saved association is only a hint. Never substitute a different
        // class, even if it is now the sole class returned for this product.
        const suggested = requestedShare ?? (response.subShareCodes.length === 1 ? response.subShareCodes[0] : undefined);
        if (!symbol.value.trim() && suggested && response.subShareCodes.includes(suggested)) symbol.value = suggested;
      }
      result.value = response;
    } catch (error) {
      if (request === generation) result.value = {
        ok: false, error: error instanceof ApiError && error.status === 429 ? 'quota' : 'unavailable',
      };
    } finally {
      if (request === generation) loading.value = false;
    }
  }
  return { valid, result, product, selected, loading, pending, unchanged, lookup, reset };
}
