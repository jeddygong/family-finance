import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

/** Keep the member selection when following a chart into its ledger and returning. */
export function useLedgerMember() {
  const route = useRoute();
  const router = useRouter();
  const path = route.path;
  return computed({
    get: () => typeof route.query.memberId === 'string' ? route.query.memberId : '',
    set(memberId: string) {
      void router.replace({ path, query: { ...route.query, memberId: memberId || undefined } });
    },
  });
}
