import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';

export function useOverviewFormat(masked: MaybeRefOrGetter<boolean>) {
  const { locale } = useI18n();
  const { formatMoney, formatSignedProfit } = useMoney();
  const percent = computed(() => new Intl.NumberFormat(locale.value, {
    style: 'percent',
    maximumFractionDigits: 1,
  }));

  function amount(cents: number | null, options: { short?: boolean; signed?: boolean } = {}) {
    if (toValue(masked)) return '••••••';
    if (cents == null) return '—';
    const text = options.signed ? formatSignedProfit(cents) : formatMoney(cents);
    // Both supported locales use a decimal point. Never trim significant digits.
    return options.short && cents % 100 === 0 ? text.replace(/\.00$/, '') : text;
  }

  function share(cents: number, total: number) {
    if (!total) return '—';
    if (cents > 0 && cents / total < 0.0005) return '<0.1%';
    return percent.value.format(cents / total);
  }

  return { amount, share };
}
