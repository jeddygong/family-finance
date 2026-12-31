import { computed, nextTick, onScopeDispose, ref, watch, type Ref } from 'vue';
import { isBankSalesCode, isChinaWealthRegCode, isChinaWealthShareCode } from '@family-finance/shared';
import { fetchBankMappings, type BankMapping } from '../../api/holdings';
import { useChinaWealthLink } from './useChinaWealthLink';

export function useBankSales(
  institutionId: Readonly<Ref<string>>, salesCode: Ref<string>, registration: Ref<string>,
  symbol: Ref<string>, enabled: Readonly<Ref<boolean>>, currency: Readonly<Ref<'CNY' | 'USD'>> = ref('CNY' as const),
) {
  const link = useChinaWealthLink(registration, symbol, enabled, currency);
  const invalid = computed(() => !!salesCode.value && !isBankSalesCode(salesCode.value));
  const matches = ref<BankMapping[]>([]);
  const state = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const retry = ref(0);
  const request = ref<BankMapping>();
  onScopeDispose(() => { request.value = undefined; });
  const remember = ref(false);
  watch([institutionId, salesCode, registration, symbol, currency], () => { remember.value = false; }, { flush: 'sync' });
  watch(registration, value => {
    if (value !== request.value?.chinaWealthRegCode) request.value = undefined;
  }, { flush: 'sync' });

  // Typing searches the household only. Changing banks invalidates both the
  // search results and any outstanding verification of a suggested link.
  watch([institutionId, salesCode, enabled, retry, currency], ([bank, code, canSearch], _, onCleanup) => {
    if (request.value && link.loading.value) link.reset();
    request.value = undefined;
    matches.value = [];
    state.value = 'idle';
    if (!canSearch || !bank || !code || !isBankSalesCode(code)) return;
    state.value = 'loading';
    let obsolete = false;
    const timer = setTimeout(async () => {
      try {
        const { items } = await fetchBankMappings(bank, code);
        if (obsolete) return;
        matches.value = items.filter(item => item.institutionId === bank && item.salesCode === code &&
          isChinaWealthRegCode(item.chinaWealthRegCode) && isChinaWealthShareCode(item.symbol));
        state.value = 'ready';
      } catch {
        if (!obsolete) state.value = 'failed';
      }
    }, 350);
    onCleanup(() => { obsolete = true; clearTimeout(timer); });
  }, { immediate: true, flush: 'sync' });

  function conflicts(item: BankMapping) {
    return (!!registration.value && registration.value !== item.chinaWealthRegCode) ||
      (!!symbol.value.trim() && symbol.value !== item.symbol);
  }

  async function verify(item: BankMapping) {
    if (link.loading.value || !matches.value.includes(item) || conflicts(item)) return;
    request.value = item;
    registration.value = item.chinaWealthRegCode;
    // v-model propagates the registration back through the parent form.
    await nextTick();
    if (request.value?.id !== item.id || registration.value !== item.chinaWealthRegCode || conflicts(item)) return;
    await link.lookup(item.symbol);
  }

  const mismatch = computed(() => !link.selected.value && !!request.value && !!link.product.value &&
    request.value.chinaWealthRegCode === registration.value && !link.product.value.subShareCodes.includes(request.value.symbol));
  const verified = computed(() => !!request.value && request.value.chinaWealthRegCode === registration.value &&
    link.selected.value === request.value.symbol);
  // Saving a holding and adding its codes to household suggestions are independent.
  const pending = computed(() => invalid.value || link.pending.value);
  const saved = computed(() => matches.value.some(item =>
    item.chinaWealthRegCode === registration.value && item.symbol === symbol.value));
  const canRemember = computed(() => !!institutionId.value && !!salesCode.value && !!registration.value &&
    !!symbol.value && !pending.value && !saved.value);
  const rememberBankMapping = computed(() => canRemember.value && remember.value);
  return {
    link, state, invalid, matches, retry, conflicts, verify, mismatch, verified, saved, pending,
    canRemember, remember, rememberBankMapping,
    lookup: () => link.lookup(request.value?.symbol),
  };
}
