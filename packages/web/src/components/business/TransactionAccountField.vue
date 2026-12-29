<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { AccountOption } from '@family-finance/shared';
import { fetchAccountOptions } from '../../api/accounts';
import { useI18n } from '../../i18n';
import { demoAwareLabel, localizeMessage } from '../../i18n/domain';

const props = defineProps<{ date: string; required: boolean; compact?: boolean; error?: string }>();
const accountId = defineModel<string | null>();
const { t } = useI18n();
const accounts = ref<AccountOption[]>([]);
const loading = ref(true);
const failed = ref(false);
const selected = computed(() => accounts.value.find(item => item.id === accountId.value));
const hint = computed(() => {
  if (selected.value && props.date < selected.value.openedOn) {
    return t('accounts.availableFrom', { date: selected.value.openedOn });
  }
  if (accountId.value && !selected.value) return t('accounts.unavailable');
  return '';
});

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    accounts.value = (await fetchAccountOptions()).items;
  } catch {
    // Saving an entry must preserve any existing link when the picker can't load.
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <el-form-item
    v-if="required || accounts.length || accountId || failed"
    :label="t(required ? 'accounts.fundingRequired' : 'accounts.funding')"
    :required="required"
    :error="error ? localizeMessage(error) : undefined"
    :class="{ compact }"
  >
    <span v-if="loading" class="field-hint">{{ t('common.loading') }}</span>
    <el-button v-else-if="failed" link type="primary" @click="load">
      {{ t('accounts.retry') }}
    </el-button>
    <span v-else-if="required && !accounts.length" class="field-hint">{{ t('accounts.noneAvailable') }}</span>
    <template v-else>
      <el-select
        :model-value="accountId || (required ? undefined : '')"
        :placeholder="t('accounts.choose')"
        :empty-values="[null, undefined]"
        @update:model-value="accountId = $event || null"
      >
        <el-option v-if="!required" :label="t('accounts.unlinked')" value="" />
        <el-option
          v-if="accountId && !selected"
          :value="accountId"
          :label="t('accounts.unavailable')"
          disabled
        />
        <el-option
          v-for="item in accounts"
          :key="item.id"
          :label="demoAwareLabel(item.name) + ' · ' + demoAwareLabel(item.ownerNickname)"
          :value="item.id"
          :disabled="date < item.openedOn"
        >
          {{ demoAwareLabel(item.name) }} · {{ demoAwareLabel(item.ownerNickname) }}
          <template v-if="date < item.openedOn"> · {{ item.openedOn }}</template>
        </el-option>
      </el-select>
      <span v-if="hint" class="field-error-text">{{ hint }}</span>
      <span v-else-if="!compact" class="field-hint">{{ t('accounts.linkHint') }}</span>
    </template>
  </el-form-item>
</template>

<style scoped>
.compact {
  margin-bottom: 0;
  min-width: 0;
}
.field-hint,
.field-error-text {
  line-height: 1.4;
  margin-top: 0.25rem;
}
</style>
