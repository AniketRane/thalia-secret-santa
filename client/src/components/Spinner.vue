<script setup>
defineProps({ label: { type: String, default: 'Loading…' }, block: { type: Boolean, default: false } });
</script>

<template>
  <div :class="block ? 'flex flex-col items-center justify-center gap-3 py-16 text-moss' : 'inline-flex items-center gap-2'" role="status">
    <svg class="h-6 w-6 animate-spin text-pine" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" fill="none" opacity="0.2" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" />
    </svg>
    <span :class="block ? 'text-sm' : 'sr-only'">{{ label }}</span>
  </div>
</template>
