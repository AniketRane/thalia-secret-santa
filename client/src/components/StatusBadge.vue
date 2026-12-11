<script>
export const STAGES = {
  invited: { label: 'Invited', tone: 'bg-cream text-moss ring-cream-200' },
  verified: { label: 'Email verified', tone: 'bg-gold-100 text-gold-700 ring-gold/30' },
  ready: { label: 'Ready for draw', tone: 'bg-pine-50 text-pine ring-pine-100' },
  not_drawn: { label: 'Yet to draw', tone: 'bg-berry-50 text-berry-700 ring-berry/20' },
  drawn: { label: 'Has drawn', tone: 'bg-evergreen text-white ring-evergreen' },
  removed: { label: 'Removed', tone: 'bg-white text-moss/70 ring-cream-200 line-through' },
};
</script>

<script setup>
import { computed } from 'vue';

const props = defineProps({ stage: { type: String, required: true } });

const meta = computed(() => STAGES[props.stage] ?? { label: props.stage, tone: 'bg-cream text-moss ring-cream-200' });
</script>

<template>
  <span :class="['badge', meta.tone]">{{ meta.label }}</span>
</template>
