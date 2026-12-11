<script setup>
import { computed } from 'vue';

const props = defineProps({ data: { type: Object, default: null } });
const FIELDS = [
  ['interests', 'Hobbies & interests'],
  ['wishes', 'Things they’d love'],
  ['avoid', 'Please avoid'],
  ['sizes', 'Sizes'],
  ['note', 'A note from them'],
];
const rows = computed(() => FIELDS.filter(([k]) => String(props.data?.[k] ?? '').trim()));
</script>

<template>
  <dl v-if="rows.length" class="grid gap-4 sm:grid-cols-2">
    <div v-for="[k, label] in rows" :key="k" :class="['rounded-2xl bg-cream/70 p-4', k === 'note' && 'sm:col-span-2']">
      <dt class="text-xs font-semibold uppercase tracking-wide text-gold-700">{{ label }}</dt>
      <dd class="mt-1 whitespace-pre-line text-[15px]">{{ data[k] }}</dd>
    </div>
  </dl>
  <p v-else class="text-sm text-moss"><slot>No hints shared yet.</slot></p>
</template>
