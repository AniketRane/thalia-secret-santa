<script setup>
import { REPO_URL } from '@/lib/ui.js';

/** Site-wide footer. `light` is for dark (festive) backgrounds. */
defineProps({ light: { type: Boolean, default: false } });
</script>

<template>
  <footer :class="['px-5 text-center text-xs', light ? 'text-white/60' : 'text-moss']">
    Thalia Technologies Pvt. Ltd. · Made with care (and a little tinsel) ·
    <a
      :href="REPO_URL"
      target="_blank"
      rel="noopener noreferrer"
      :class="['underline underline-offset-4', light ? 'hover:text-white' : 'hover:text-evergreen']"
      >Open source on GitHub</a
    >
  </footer>
</template>
