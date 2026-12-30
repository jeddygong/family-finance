<script setup lang="ts">
import AppDialog from '../common/AppDialog.vue';
import { ref } from 'vue';
import { TrendingUp } from 'lucide-vue-next';
import HoldingCreateForm from '../business/HoldingCreateForm.vue';
import { useI18n } from '../../i18n';
import { useModalsStore } from '../../stores/modals';

const form = ref<InstanceType<typeof HoldingCreateForm>>();
const modals = useModalsStore();
const { t } = useI18n();

function handleSaved() {
  modals.notifyHoldingsChanged();
  modals.closeHoldingCreate();
}
</script>

<template>
  <AppDialog
    :busy="form?.submitting"
    v-model="modals.holdingCreateOpen"
    width="620px"
    align-center
    destroy-on-close
    class="responsive-dialog"
  >
    <template #header>
      <div class="dialog-head">
        <span class="metric-icon metric-icon-blue">
          <TrendingUp :size="18" :stroke-width="1.75" />
        </span>
        <div>
          <h3 class="section-title">{{ t('holdingCreate.modalTitle') }}</h3>
          <p class="field-hint">{{ t('holdingCreate.modalSub') }}</p>
        </div>
      </div>
    </template>
    <HoldingCreateForm ref="form" modal @cancel="modals.closeHoldingCreate()" @saved="handleSaved" />
  </AppDialog>
</template>

<style scoped>
.dialog-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
}
</style>
