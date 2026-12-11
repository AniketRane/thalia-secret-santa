<script setup>
defineProps({
  title: { type: String, required: true },
  icon: { type: [Object, Function], default: null },
});
</script>

<template>
  <div class="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-cream-200 bg-snow px-6 py-12 text-center">
    <span v-if="icon" class="grid h-14 w-14 place-items-center rounded-2xl bg-pine-50 text-pine">
      <component :is="icon" class="h-7 w-7" aria-hidden="true" />
    </span>
    <h3 class="text-lg font-semibold">{{ title }}</h3>
    <div class="max-w-md text-sm text-moss"><slot /></div>
    <div v-if="$slots.actions" class="mt-2 flex flex-wrap justify-center gap-2"><slot name="actions" /></div>
  </div>
</template>
