import { ref } from 'vue';
import { defineStore } from 'pinia';
import { MESSAGES, UNDO_MS } from '@family-finance/shared';
import { ApiError } from '../api/client';
import { useUiStore } from './ui';

export interface UndoTask {
  message: string;
  onRestore: () => Promise<void>;
}

export const useUndoStore = defineStore('undo', () => {
  const visible = ref(false);
  const message = ref('');
  const remainingSeconds = ref(Math.ceil(UNDO_MS / 1000));
  const restoring = ref(false);

  let currentHandler: (() => Promise<void>) | null = null;
  let expiresAtMs = 0;
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  function clearTimers(): void {
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function dismiss(): void {
    clearTimers();
    visible.value = false;
    message.value = '';
    currentHandler = null;
    restoring.value = false;
  }

  function show(task: UndoTask): void {
    clearTimers();
    visible.value = true;
    message.value = task.message;
    currentHandler = task.onRestore;
    restoring.value = false;
    expiresAtMs = Date.now() + UNDO_MS;
    remainingSeconds.value = Math.ceil(UNDO_MS / 1000);

    tickTimer = setInterval(() => {
      const leftMs = expiresAtMs - Date.now();
      remainingSeconds.value = Math.max(0, Math.ceil(leftMs / 1000));
    }, 250);

    dismissTimer = setTimeout(() => {
      dismiss();
    }, UNDO_MS);
  }

  async function triggerUndo(): Promise<void> {
    if (!currentHandler || restoring.value) return;
    const handler = currentHandler;
    clearTimers();
    restoring.value = true;
    const ui = useUiStore();
    try {
      await handler();
      dismiss();
      ui.showToast(MESSAGES.restoredToast, 'success');
    } catch (error) {
      dismiss();
      const reason =
        error instanceof ApiError || error instanceof Error ? error.message : '恢复失败，请刷新重试';
      ui.showToast(reason, 'error');
    }
  }

  return {
    visible,
    message,
    remainingSeconds,
    restoring,
    show,
    dismiss,
    triggerUndo,
  };
});
