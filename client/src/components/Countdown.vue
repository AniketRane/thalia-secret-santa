<script setup>
import { computed } from 'vue';
import { useNow, countdownParts } from '@/lib/ui.js';

const props = defineProps({ to: { type: String, required: true }, light: { type: Boolean, default: false } });
const now = useNow(1000);
const parts = computed(() => countdownParts(props.to, now.value));
const units = computed(() =>
  parts.value
    ? [
        ['days', parts.value.days],
        ['hrs', parts.value.hours],
        ['min', parts.value.minutes],
        ['sec', parts.value.seconds],
      ]
    : [],
);
const spoken = computed(() =>
  parts.value ? `${parts.value.days} days, ${parts.value.hours} hours and ${parts.value.minutes} minutes to go` : '',
);
</script>

<template>
  <div v-if="parts && !parts.done" class="flex gap-2" :aria-label="spoken" role="timer">
    <div
      v-for="[label, value] in units"
      :key="label"
      :class="['min-w-14 rounded-2xl px-2.5 py-2 text-center', light ? 'bg-white/10 text-white ring-1 ring-white/15' : 'bg-cream text-evergreen']"
      aria-hidden="true"
    >
      <div class="font-display text-2xl font-semibold tabular-nums">{{ String(value).padStart(2, '0') }}</div>
      <div :class="['text-[10px] font-semibold uppercase tracking-wider', light ? 'text-gold' : 'text-moss']">{{ label }}</div>
    </div>
  </div>
</template>
