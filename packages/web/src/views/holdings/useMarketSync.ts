import { ref } from 'vue';
import { ApiError } from '../../api/client';
import type { EnrichedHolding } from '../../api/holdings';
import { syncMarket } from '../../api/market';
import { isDemo } from '../../demo-mode';
import { t } from '../../i18n';
import { useUiStore } from '../../stores/ui';
import { syncFeedback } from './marketDisplay';

export function useMarketSync(reload: () => Promise<void>) {
  const ui = useUiStore();
  const syncing = ref('');
  async function refreshPrice(item: EnrichedHolding) {
    if (isDemo || syncing.value || !item.canEdit || item.summary.status !== 'active' || item.market?.mode !== 'ready') return;
    syncing.value = item.id;
    try {
      const { items } = await syncMarket({ holdingId: item.id });
      const { message, variant } = syncFeedback(items);
      ui.showToast(message, variant, 4200);
      await reload();
    } catch (error) {
      const limited = error instanceof ApiError && error.status === 429;
      ui.showToast(t(limited ? 'market.error.quota' : 'quotes.unconfirmed'), 'error', 5000);
    } finally {
      syncing.value = '';
    }
  }
  return { syncing, refreshPrice };
}
