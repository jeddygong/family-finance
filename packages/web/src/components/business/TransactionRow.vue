<script setup lang="ts">
import { Pencil, Trash2 } from 'lucide-vue-next';
import type { EnrichedTransaction } from '../../api/transactions';
import { useI18n } from '../../i18n';
import { categoryLabel, demoAwareLabel, txTypeLabel } from '../../i18n/domain';
import AmountText from '../common/AmountText.vue';

defineProps<{
  item: EnrichedTransaction;
}>();

const emit = defineEmits<{
  edit: [item: EnrichedTransaction];
  delete: [item: EnrichedTransaction];
}>();

const { t } = useI18n();
</script>

<template>
  <div class="tx-row">
    <div class="tx-left">
      <div class="tx-top">
        <el-tag
          size="small"
          effect="light"
          round
          :type="item.type === 'income' ? 'success' : 'danger'"
        >
          {{ txTypeLabel(item.type) }}
        </el-tag>
        <span class="tx-category">{{ categoryLabel(item.categoryName) }}</span>
        <span class="tx-time mono">{{ item.occurredAt.slice(11, 16) }}</span>
      </div>
      <span v-if="item.accountName" class="tx-account">{{ demoAwareLabel(item.accountName) }}</span>
      <div class="tx-sub">
        <span class="tx-recorder">
          {{ demoAwareLabel(item.createdByNickname) }}
          <span v-if="item.createdByStatus === 'removed'" class="removed-label">
            {{ t('common.removedSuffix') }}
          </span>
        </span>
        <span v-if="item.note" class="tx-note">· {{ demoAwareLabel(item.note) }}</span>
      </div>
    </div>

    <div class="tx-right">
      <AmountText
        :cents="item.amountCents"
        :mode="item.type === 'income' ? 'income' : 'expense'"
        class="tx-amount"
      />
      <div v-if="item.canEdit" class="tx-actions">
        <el-button
          text
          circle
          size="small"
          :aria-label="t('ledger.editEntryAria')"
          @click="emit('edit', item)"
        >
          <Pencil :size="15" :stroke-width="1.75" />
        </el-button>
        <el-button
          text
          circle
          size="small"
          type="danger"
          :aria-label="t('ledger.deleteEntryAria')"
          @click="emit('delete', item)"
        >
          <Trash2 :size="15" :stroke-width="1.75" />
        </el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tx-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.9rem 1rem;
  border-bottom: 1px solid var(--color-divider);
  transition: background-color 0.15s ease;
}

.tx-row:last-child {
  border-bottom: none;
}

.tx-row:hover {
  background: var(--color-surface-hover);
}

.tx-left {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
}

.tx-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.tx-category {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-ink);
}

.tx-time,
.tx-account {
  font-size: 12px;
  color: var(--color-muted);
  overflow-wrap: anywhere;
}

.tx-sub {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 12px;
  color: var(--color-muted);
  min-width: 0;
}

.tx-recorder {
  overflow-wrap: anywhere;
}

.removed-label {
  color: var(--color-placeholder);
}

.tx-note {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tx-right {
  display: flex;
  align-items: center;
  justify-content: end;
  flex-wrap: wrap;
  max-width: 60%;
  overflow-wrap: anywhere;
  gap: 0.5rem;
  flex-shrink: 0;
}

.tx-amount {
  font-size: 16px;
  font-weight: 600;
}

.tx-actions {
  display: inline-flex;
  align-items: center;
}

@media (max-width: 399px) {
  .tx-right {
    flex-direction: column;
    align-items: flex-end;
  }
}
</style>
