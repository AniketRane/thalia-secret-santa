<script setup>
import Toasts from '@/components/Toasts.vue';
</script>

<template>
  <a
    href="#main"
    class="sr-only z-50 rounded-full bg-evergreen px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
  >
    Skip to content
  </a>
  <RouterView />
  <Toasts />
</template>
