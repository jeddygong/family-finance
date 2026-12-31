<script setup lang="ts">
import { computed } from 'vue';
import { isInvestmentAccount, type AccountListItem } from '@family-finance/shared';
import { useI18n } from '../../i18n';
import { useMoney } from '../../i18n/money';

const props = defineProps<{ account: AccountListItem }>();
const { t } = useI18n();
const { formatMoney } = useMoney();
const showHoldings = computed(() =>
  isInvestmentAccount(props.account.type) && props.account.linkedMarketCents != null,
);
const total = computed(() => props.account.balanceCents + props.account.linkedMarketCents);
</script>

<template>
  <dl class="amounts">
    <div class="row-between" :class="{ primary: !showHoldings }">
      <dt class="metric-label">{{ t('accounts.balance') }}</dt>
      <dd class="mono" :class="{ outgoing: account.balanceCents < 0 }">{{ formatMoney(account.balanceCents) }}</dd>
    </div>
    <template v-if="showHoldings">
      <div class="row-between">
        <dt class="metric-label">{{ t('accounts.linkedValue') }}</dt>
        <dd class="mono">{{ formatMoney(account.linkedMarketCents) }}</dd>
      </div>
      <div class="row-between primary">
        <dt class="metric-label">{{ t('accounts.combinedValue') }}</dt>
        <dd class="mono" :class="{ outgoing: total < 0 }">{{ formatMoney(total) }}</dd>
      </div>
    </template>
  </dl>
</template>

<style scoped>
.amounts {
  display: grid;
  gap: 0.45rem;
  margin: 0;
  font-size: 14px;
  line-height: 1.35;
}
.row-between {
  flex-wrap: wrap;
  gap: 0.2rem 0.6rem;
}
dd {
  margin: 0 0 0 auto;
  text-align: right;
}
.primary {
  border-top: 1px solid var(--color-divider);
  padding-top: 0.7rem;
  font-size: 17px;
  font-weight: 700;
}
.primary .metric-label {
  font-weight: 600;
}
.outgoing {
  color: var(--color-ledger-expense);
}
</style>
