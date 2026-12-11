<script setup>
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-vue-next';
import { toasts, dismissToast } from '@/lib/ui.js';

const icons = { success: CheckCircle2, error: AlertTriangle, info: Info };
const tone = {
  success: 'border-pine-100 bg-white text-evergreen',
  error: 'border-berry/25 bg-berry-50 text-berry-700',
  info: 'border-gold/30 bg-gold-100 text-gold-700',
};
</script>

<template>
  <div class="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:pr-6">
    <TransitionGroup
      enter-active-class="transition duration-300"
      enter-from-class="translate-y-2 opacity-0"
      leave-active-class="transition duration-200"
      leave-to-class="opacity-0"
    >
      <div
        v-for="t in toasts"
        :key="t.id"
        :role="t.type === 'error' ? 'alert' : 'status'"
        :class="['pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border px-4 py-3 shadow-lift', tone[t.type]]"
      >
        <component :is="icons[t.type]" class="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <p class="flex-1 text-sm font-medium">{{ t.message }}</p>
        <button class="rounded-full p-1 opacity-70 hover:opacity-100" aria-label="Dismiss notification" @click="dismissToast(t.id)">
          <X class="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
