import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue';
import { ApiError } from '../../api/client';
import { fetchHoldingsOverview, type HoldingsOverviewResponse } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useDictionaryStore } from '../../stores/dictionary';
import { useModalsStore } from '../../stores/modals';
import { useHoldingRefresh } from './useHoldingRefresh';

const hideAmounts = ref(false);

export function useHoldingsOverview(paused: () => boolean, memberId?: Ref<string>) {
  const auth = useAuthStore();
  const dict = useDictionaryStore();
  const modals = useModalsStore();
  const { t } = useI18n();
  const loading = ref(true);
  const loadError = ref('');

  const data = shallowRef<HoldingsOverviewResponse>();
  const totals = computed(() => data.value?.totals ?? { totalMarketCents: 0, totalGainCents: 0 });
  const maturingOrOverdue = computed(() => data.value?.attention.maturingOrOverdue ?? []);
  const staleValuation = computed(() => data.value?.attention.staleValuation ?? []);
  const groups = computed(() => data.value?.groups ?? []);
  const settled = computed(() => data.value?.settled ?? []);

  const activeItems = computed(() => groups.value.flatMap((group) => group.items));
  const linkedMarket = computed(() => activeItems.value.find((item) => item.market?.mode === 'ready')?.market);
  const allHoldings = computed(() => [...activeItems.value, ...settled.value]);
  let request = 0;
  const refresh = useHoldingRefresh(
    () => loading.value || paused(),
    () => linkedMarket.value?.autoSync || activeItems.value.some(({ market }) =>
      market?.pausedUntil && Date.parse(market.pausedUntil) <= Date.now()),
    () => loadOverview(true),
  );
  async function loadOverview(background = false) {
    const token = ++request;
    if (!background) {
      loading.value = true;
      loadError.value = '';
    }
    try {
      const [res] = await Promise.all([fetchHoldingsOverview(memberId?.value), dict.loadMembers()]);
      if (token !== request || (background && !refresh.available())) return;
      loadError.value = '';
      refresh.markLoaded();
      auth.setToday(res.today);
      data.value = res;
    } catch (error) {
      if (token !== request || background) return;
      loadError.value = error instanceof ApiError ? error.message : t('holdings.loadError');
    } finally {
      if (token === request) loading.value = false;
    }
  }

  watch([() => memberId?.value, () => modals.holdingsVersion], ([member], [previous]) => {
    if (member !== previous) data.value = undefined;
    void loadOverview();
  });

  onMounted(() => { void loadOverview(); });
  onBeforeUnmount(() => { request++; });
  return {
    activeItems, allHoldings, groups, settled, maturingOrOverdue, staleValuation, linkedMarket,
    loading, loadError, totals, hideAmounts, loadOverview,
  };
}
