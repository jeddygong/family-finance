<script setup lang="ts">
import { ref } from 'vue';
import { ElDialog } from 'element-plus';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ busy?: boolean }>();
const dialog = ref<InstanceType<typeof ElDialog>>();

function onEscape(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat) {
    event.stopPropagation();
    return;
  }
  // ElSelect consumes Escape even when its menu is already closed. Let open
  // menus and the dialog's own focus trap handle all other cases.
  if (!(event.target instanceof Element) ||
      !event.target.matches('.el-select [role="combobox"][aria-expanded="false"]')) return;
  event.preventDefault();
  event.stopPropagation();
  if (!props.busy) dialog.value?.handleClose();
}
</script>

<template>
  <ElDialog
    ref="dialog"
    v-bind="$attrs"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    @keydown.esc.capture="onEscape"
  >
    <template v-if="$slots.header" #header><slot name="header" /></template>
    <slot />
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </ElDialog>
</template>
