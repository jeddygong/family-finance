import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { MESSAGES, UNDO_MS } from '@family-finance/shared';
import { useUiStore } from '../src/stores/ui';
import { useUndoStore } from '../src/stores/undo';

describe('undo store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows undo bar for UNDO_MS (5s) and auto-dismisses when elapsed', () => {
    const undo = useUndoStore();
    const restoreFn = vi.fn().mockResolvedValue(undefined);

    undo.show({ message: '已删除 1 笔记录', onRestore: restoreFn });
    expect(undo.visible).toBe(true);
    expect(undo.remainingSeconds).toBe(5);

    vi.advanceTimersByTime(UNDO_MS);
    expect(undo.visible).toBe(false);
    expect(restoreFn).not.toHaveBeenCalled();
  });

  it('executes restore callback and displays MESSAGES.restoredToast on triggerUndo', async () => {
    const undo = useUndoStore();
    const ui = useUiStore();
    const restoreFn = vi.fn().mockResolvedValue(undefined);

    undo.show({ message: '已删除 1 笔记录', onRestore: restoreFn });
    await undo.triggerUndo();

    expect(restoreFn).toHaveBeenCalledTimes(1);
    expect(undo.visible).toBe(false);
    expect(ui.toastVisible).toBe(true);
    expect(ui.toastMessage).toBe(MESSAGES.restoredToast);
    expect(ui.toastVariant).toBe('success');
  });

  it('displays error toast if restore fails', async () => {
    const undo = useUndoStore();
    const ui = useUiStore();
    const restoreFn = vi.fn().mockRejectedValue(new Error('已超过撤销时限'));

    undo.show({ message: '已删除', onRestore: restoreFn });
    await undo.triggerUndo();

    expect(undo.visible).toBe(false);
    expect(ui.toastVisible).toBe(true);
    expect(ui.toastMessage).toBe('已超过撤销时限');
    expect(ui.toastVariant).toBe('error');
  });
});
