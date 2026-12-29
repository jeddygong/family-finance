import { onBeforeUnmount, onMounted } from 'vue';
import { todayInTimeZone } from '@family-finance/shared';
import { isDemo } from '../../demo-mode';
import { useAuthStore } from '../../stores/auth';
import { useModalsStore } from '../../stores/modals';

// Only reread the household ledger. The server owns quote requests and determines
// the valuation day. A local date change also refreshes manual-only holdings.
export function useHoldingRefresh(
  paused: () => boolean,
  autoSync: () => boolean | undefined,
  refresh: () => Promise<void>,
) {
  const auth = useAuthStore();
  const modals = useModalsStore();
  let loadedDay = '';
  let timer: number | undefined;
  let active = false;
  let refreshing = false;

  function available() {
    return active && !document.hidden && !modals.holdingCreateOpen && !modals.transactionOpen && !paused();
  }
  async function check() {
    if (refreshing || !loadedDay || !available()) return;
    if (!autoSync() && loadedDay === todayInTimeZone(auth.family?.timezone)) return;
    refreshing = true;
    try {
      await refresh();
    } finally {
      refreshing = false;
    }
  }

  onMounted(() => {
    if (isDemo) return;
    active = true;
    timer = window.setInterval(check, 75_000);
    document.addEventListener('visibilitychange', check);
  });
  onBeforeUnmount(() => {
    active = false;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  });
  return {
    available,
    markLoaded() { loadedDay = todayInTimeZone(auth.family?.timezone); },
  };
}
