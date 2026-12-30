import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ApiError } from '../../api/client';
import { fetchHoldingsOverview, type EnrichedHolding, type HoldingInstitutionGroup } from '../../api/holdings';
import { useI18n } from '../../i18n';
import { useAuthStore } from '../../stores/auth';
import { useModalsStore } from '../../stores/modals';
import { useHoldingRefresh } from './useHoldingRefresh';

const hideAmounts = ref(false);

export function useHoldingsOverview(paused: () => boolean) {
  const auth = useAuthStore();
  const modals = useModalsStore();
  const { t } = useI18n();
  const loading = ref(true);
  const loadError = ref('');

  const totals = ref({ totalMarketCents: 0, totalGainCents: 0 });
  const maturingOrOverdue = ref<EnrichedHolding[]>([]);
  const staleValuation = ref<EnrichedHolding[]>([]);
  const groups = ref<HoldingInstitutionGroup[]>([]);
  const settled = ref<EnrichedHolding[]>([]);

  const activeItems = computed(() => groups.value.flatMap((group) => group.items));
  const linkedMarket = computed(() => activeItems.value.find((item) => item.market?.mode === 'ready')?.market);
  const allHoldings = computed(() => [...activeItems.value, ...settled.value]);
  let request = 0;
  const refresh = useHoldingRefresh(
    () => loading.value || paused(),
    () => linkedMarket.value?.autoSync,
    () => loadOverview(true),
  );
  async function loadOverview(background = false) {
    const token = ++request;
    if (!background) {
      loading.value = true;
      loadError.value = '';
    }
    try {
      const res = await fetchHoldingsOverview();
      if (token !== request || (background && !refresh.available())) return;
      loadError.value = '';
      refresh.markLoaded();
      auth.setToday(res.today);
      totals.value = res.totals;
      maturingOrOverdue.value = res.attention.maturingOrOverdue;
      staleValuation.value = res.attention.staleValuation;
      groups.value = res.groups;
      settled.value = res.settled;
    } catch (error) {
      if (token !== request || background) return;
      loadError.value = error instanceof ApiError ? error.message : t('holdings.loadError');
    } finally {
      if (token === request) loading.value = false;
    }
  }

  watch(
    () => modals.holdingsVersion,
    () => {
      void loadOverview();
    },
  );

  onMounted(() => { void loadOverview(); });
  onBeforeUnmount(() => { request++; });
  return {
    activeItems, allHoldings, groups, settled, maturingOrOverdue, staleValuation, linkedMarket,
    loading, loadError, totals, hideAmounts, loadOverview,
  };
}
