import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import {
  isBankSalesCode, isChinaWealthRegCode, mainlandListing,
  type BankProvider, type ChinaLookupInput, type ChinaLookupResult, type MarketFailure,
} from '@family-finance/shared';
import { ApiError } from '../../api/client';
import { lookupChinaQuote } from '../../api/market';
import type { MessageKey } from '../../i18n';
import type { ChinaProvider } from './marketSettings';

type SecurityType = Extract<ChinaLookupInput, { provider: 'eastmoney' }>['type'];

export function useChinaLookup(provider: ChinaProvider, cmbAvailable: boolean, onActivity: () => void) {
  const bank = ref<BankProvider>(cmbAvailable ? 'cmb' : 'icbc');
  const type = ref<SecurityType>('fund');
  const currency = ref<'CNY' | 'USD'>('CNY');
  const code = ref('');
  const normalized = computed(() => code.value.trim().toUpperCase());
  const shares = shallowRef<Extract<ChinaLookupResult, { kind: 'shares' }>>();
  const share = ref('');
  const result = shallowRef<Extract<ChinaLookupResult, { kind: 'quote' | 'bank' }>>();
  const error = ref<MessageKey>();
  const loading = ref(false);
  let current: AbortController | undefined;

  function cancel() {
    current?.abort();
    current = undefined;
    loading.value = false;
  }
  onScopeDispose(cancel);
  watch([code, type, bank, currency], () => {
    cancel();
    result.value = undefined;
    shares.value = undefined;
    error.value = undefined;
    share.value = '';
  }, { flush: 'sync' });

  function failure(reason: MarketFailure | 'disabled'): MessageKey {
    if (reason === 'disabled') return 'market.lookup.disabled';
    if (reason === 'invalid_key' && provider === 'banks' && bank.value === 'cmb') return 'market.lookup.cmbKey';
    if (reason === 'invalid_symbol') {
      if (provider === 'banks') return 'market.lookup.wrongBank';
      return provider === 'eastmoney' ? 'market.lookup.wrongType' : 'market.lookup.wrongShare';
    }
    return `market.error.${reason}`;
  }

  function request(): ChinaLookupInput | undefined {
    const symbol = normalized.value;
    if (provider === 'banks') {
      if (bank.value === 'cmb' && !cmbAvailable) error.value = 'market.cmbMissing';
      else if (!isBankSalesCode(symbol)) error.value = 'bankSales.invalid';
      else return { provider, bank: bank.value, salesCode: symbol };
    } else if (provider === 'eastmoney') {
      if (!/^\d{6}$/.test(symbol)) error.value = 'market.lookup.invalidCode';
      else if (type.value !== 'fund' && !mainlandListing({ type: type.value, symbol, exchange: '' })) {
        error.value = 'market.lookup.wrongType';
      } else return { provider, symbol, type: type.value };
    } else if (!isChinaWealthRegCode(symbol)) error.value = 'wealth.invalidCode';
    else if (shares.value?.subShareCodes.length && !share.value) error.value = 'market.lookup.selectShare';
    else return {
      provider, prodRegCode: symbol, currency: currency.value,
      ...(share.value && { subShareCode: share.value }),
    };
  }

  async function submit() {
    if (loading.value) return;
    result.value = undefined;
    error.value = undefined;
    const input = request();
    if (!input) return;
    current = new AbortController();
    const { signal } = current;
    loading.value = true;
    try {
      let data = await lookupChinaQuote(input, signal);
      if (signal.aborted) return;
      if (data.ok && data.kind === 'shares' && input.provider === 'chinawealth') {
        shares.value = data;
        // A registration identifies the product. Never guess between classes.
        if (data.subShareCodes.length !== 1) return;
        share.value = data.subShareCodes[0]!;
        data = await lookupChinaQuote({ ...input, subShareCode: share.value }, signal);
        if (signal.aborted) return;
      }
      if (!data.ok) error.value = failure(data.error);
      else if (data.kind !== 'shares') result.value = data;
      else error.value = 'market.error.invalid_data';
    } catch (cause) {
      if (signal.aborted) return;
      const status = cause instanceof ApiError ? cause.status : 0;
      error.value = failure(status === 429 ? 'quota' : status === 400 ? 'invalid_symbol' : 'unavailable');
    } finally {
      if (!signal.aborted) {
        current = undefined;
        loading.value = false;
      }
      onActivity();
    }
  }

  async function chooseShare(value: string) {
    if (!shares.value?.subShareCodes.includes(value)) return;
    cancel();
    share.value = value;
    await submit();
  }

  return { bank, type, currency, code, normalized, shares, share, result, error, loading, submit, chooseShare, cancel };
}
