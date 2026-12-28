<script setup lang="ts">
import { RotateCcw } from 'lucide-vue-next';
import { useI18n } from '../../i18n';
import { useUndoStore } from '../../stores/undo';

const undo = useUndoStore();
const { t } = useI18n();
</script>

<template>
  <Transition name="slide-up">
    <div v-if="undo.visible" class="undo-toast" role="status" aria-live="polite">
      <div class="undo-text">
        <span>{{ undo.message }}</span>
        <span class="undo-countdown mono">{{ undo.remainingSeconds }}s</span>
      </div>
      <button
        type="button"
        class="undo-btn"
        :disabled="undo.restoring"
        @click="undo.triggerUndo()"
      >
        <RotateCcw :size="15" :stroke-width="1.75" />
        <span>{{ undo.restoring ? t('common.restoring') : t('common.undo') }}</span>
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.undo-toast {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(var(--tabbar-height) + var(--safe-bottom) + 0.75rem);
  z-index: 55;
  width: min(calc(100% - 2rem), 420px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: var(--radius-md);
  background: var(--color-ink);
  color: #ffffff;
  box-shadow: var(--shadow-level-3);
}

@media (min-width: 1024px) {
  .undo-toast {
    left: auto;
    right: 2rem;
    bottom: 2rem;
    transform: none;
    width: auto;
    min-width: 300px;
  }
}

.undo-text {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 13px;
}

.undo-countdown {
  font-size: 12px;
  color: #94a3b8;
}

.undo-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  border: none;
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  padding: 0.35rem 0.75rem;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
}

.undo-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.24);
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.slide-up-enter-from,
.slide-up-leave-to {
  opacity: 0;
  transform: translate(-50%, 10px);
}

@media (min-width: 1024px) {
  .slide-up-enter-from,
  .slide-up-leave-to {
    transform: translateY(10px);
  }
}
</style>
