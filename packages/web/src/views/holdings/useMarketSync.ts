import { ref } from 'vue';
import { ApiError } from '../../api/client';
import type { EnrichedHolding } from '../../api/holdings';
import { syncMarket } from '../../api/market';
import { isDemo } from '../../demo-mode';
import { t } from '../../i18n';
import { useUiStore } from '../../stores/ui';
import { syncFeedback } from './marketDisplay';

export function canRefreshPrice(item: EnrichedHolding) {
  return item.canEdit && item.summary.status === 'active' && item.market?.mode === 'ready' && !item.market.pausedUntil;
}

export function useMarketSync(reload: () => Promise<void>) {
  const ui = useUiStore();
  const syncing = ref('');
  async function refresh(scope: Parameters<typeof syncMarket>[0]) {
    if (isDemo || syncing.value) return;
    syncing.value = scope.holdingId ?? 'portfolio';
    try {
      const { items } = await syncMarket(scope);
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
  function refreshPrice(item: EnrichedHolding) {
    if (canRefreshPrice(item)) return refresh({ holdingId: item.id });
  }
  function refreshPortfolio(memberId = '') {
    return refresh(memberId ? { memberId } : {});
  }
  function retryFailed(memberId = '') {
    return refresh({ failedOnly: true, ...(memberId ? { memberId } : {}) });
  }
  return { syncing, refreshPrice, refreshPortfolio, retryFailed };
}
