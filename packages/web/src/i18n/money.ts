import { computed } from 'vue';
import {
  DEFAULT_CURRENCY,
  currencyFractionDigits,
  formatMoney,
  formatSignedProfit,
  getCurrencySymbol,
  type CurrencyCode,
} from '@family-finance/shared';
import { useAuthStore } from '../stores/auth';
import { useI18n } from './index';

export function useMoney() {
  const auth = useAuthStore();
  const { locale } = useI18n();
  const currencyCode = computed(() => auth.family?.currency ?? DEFAULT_CURRENCY);
  const wholeAmounts = computed(() => currencyFractionDigits(currencyCode.value) === 0);
  const pctFormat = computed(() => new Intl.NumberFormat(locale.value, {
    style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }));
  return {
    currencyCode,
    currencySymbol: computed(() => getCurrencySymbol(currencyCode.value, locale.value)),
    currencySymbolFor: (currency: CurrencyCode) => getCurrencySymbol(currency, locale.value),
    amountPlaceholder: computed(() => wholeAmounts.value ? '0' : '0.00'),
    amountPlaceholderFor: (currency: CurrencyCode) => currencyFractionDigits(currency) === 0 ? '0' : '0.00',
    amountInputMode: computed(() => wholeAmounts.value ? 'numeric' : 'decimal'),
    amountInputModeFor: (currency: CurrencyCode) => currencyFractionDigits(currency) === 0 ? 'numeric' : 'decimal',
    formatMoney: (cents: number) => formatMoney(cents, currencyCode.value, locale.value),
    formatCurrency: (cents: number, currency: CurrencyCode) => formatMoney(cents, currency, locale.value),
    formatUsd: (cents: number) => formatMoney(cents, 'USD', locale.value),
    formatSignedProfit: (cents: number) => formatSignedProfit(cents, currencyCode.value, locale.value),
    formatRate: (value: number) => pctFormat.value.format(value / 100),
  };
}
