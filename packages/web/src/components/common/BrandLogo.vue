<script setup lang="ts">
import logoUrl from '../../assets/logo.png';

withDefaults(
  defineProps<{
    size?: number;
    alt?: string;
  }>(),
  {
    size: 36,
    alt: 'Family Finance',
  },
);
</script>

<template>
  <img
    :src="logoUrl"
    :alt="alt"
    :width="size"
    :height="size"
    class="brand-logo-img"
    decoding="async"
  />
</template>

<style scoped>
.brand-logo-img {
  display: block;
  flex-shrink: 0;
  object-fit: cover;
  border-radius: 22%;
  box-shadow: 0 4px 12px -3px rgba(0, 81, 213, 0.35);
}
</style>
