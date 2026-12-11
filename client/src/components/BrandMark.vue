<script setup>
defineProps({
  light: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
});
</script>

<template>
  <div class="flex items-center gap-3">
    <svg :class="compact ? 'h-9 w-9' : 'h-11 w-11'" viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" :fill="light ? 'rgba(255,255,255,0.1)' : '#123B2A'" />
      <rect x="14" y="28" width="36" height="24" rx="3" fill="#B8323C" />
      <rect x="11" y="21" width="42" height="9" rx="3" fill="#D04450" />
      <rect x="29" y="21" width="6" height="31" fill="#D6AD60" />
      <path
        d="M32 21c-4-9-14-9-12-2 1 3 7 3 12 2zm0 0c4-9 14-9 12-2-1 3-7 3-12 2z"
        fill="none"
        stroke="#D6AD60"
        stroke-width="3"
        stroke-linejoin="round"
      />
    </svg>
    <div class="leading-tight">
      <div :class="['font-display font-semibold', compact ? 'text-lg' : 'text-xl', light ? 'text-white' : 'text-evergreen']">
        Thalia Secret Santa
      </div>
      <div :class="['text-[11px] font-semibold uppercase tracking-[0.14em]', light ? 'text-gold' : 'text-gold-700']">
        Thalia Technologies Pvt. Ltd.
      </div>
    </div>
  </div>
</template>
