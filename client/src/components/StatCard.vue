<script setup>
import { computed } from 'vue';

const props = defineProps({
  label: { type: String, required: true },
  value: { type: Number, required: true },
  total: { type: Number, default: null },
  icon: { type: [Object, Function], default: null },
  tone: { type: String, default: 'pine' },
});

const pct = computed(() => (props.total ? Math.round((props.value / props.total) * 100) : null));
const bar = { pine: 'bg-pine', berry: 'bg-berry', gold: 'bg-gold', evergreen: 'bg-evergreen' };
const chip = { pine: 'bg-pine-50 text-pine', berry: 'bg-berry-50 text-berry', gold: 'bg-gold-100 text-gold-700', evergreen: 'bg-pine-100 text-evergreen' };
</script>

<template>
  <div class="card card-pad flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <span class="text-sm font-semibold text-moss">{{ label }}</span>
      <span v-if="icon" :class="['grid h-9 w-9 place-items-center rounded-xl', chip[tone]]">
        <component :is="icon" class="h-[18px] w-[18px]" aria-hidden="true" />
      </span>
    </div>
    <div class="flex items-baseline gap-2">
      <span class="font-display text-4xl font-semibold text-evergreen tabular-nums">{{ value }}</span>
      <span v-if="total !== null" class="text-sm text-moss">of {{ total }}</span>
    </div>
    <div
      v-if="pct !== null"
      class="h-2 overflow-hidden rounded-full bg-cream"
      role="progressbar"
      :aria-valuenow="pct"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-label="`${label}: ${pct}%`"
    >
      <div :class="['h-full rounded-full transition-[width] duration-700', bar[tone]]" :style="{ width: `${pct}%` }" />
    </div>
  </div>
</template>
