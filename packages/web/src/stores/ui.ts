import { ref } from 'vue';
import { defineStore } from 'pinia';
import { ElMessage, ElMessageBox } from 'element-plus';
import { t } from '../i18n';
import { localizeMessage } from '../i18n/domain';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export const useUiStore = defineStore('ui', () => {
  const toastVisible = ref(false);
  const toastMessage = ref('');
  const toastVariant = ref<ToastVariant>('info');
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function showToast(message: string, variant: ToastVariant = 'info', durationMs = 2600): void {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastMessage.value = message;
    toastVariant.value = variant;
    toastVisible.value = true;
    toastTimer = setTimeout(() => {
      toastVisible.value = false;
      toastTimer = null;
    }, durationMs);

    if (typeof document !== 'undefined') {
      ElMessage({
        message: localizeMessage(message),
        type: variant,
        duration: durationMs,
        plain: true,
      });
    }
  }

  function hideToast(): void {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastVisible.value = false;
  }

  async function confirm(options: ConfirmOptions): Promise<boolean> {
    if (typeof document === 'undefined') {
      return true;
    }
    try {
      await ElMessageBox.confirm(options.message, options.title, {
        confirmButtonText: options.confirmLabel ?? t('common.confirm'),
        cancelButtonText: options.cancelLabel ?? t('common.cancel'),
        type: options.danger ? 'warning' : 'info',
        confirmButtonClass: options.danger ? 'el-button--danger' : '',
        closeOnClickModal: false,
        closeOnPressEscape: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  return {
    toastVisible,
    toastMessage,
    toastVariant,
    showToast,
    hideToast,
    confirm,
  };
});
