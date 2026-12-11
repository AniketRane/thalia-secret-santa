<script setup>
/**
 * Accessible modal built on the native <dialog> element (focus trapping, Esc to close and
 * inert background are provided by the browser).
 */
import { ref, watch, onMounted, nextTick } from 'vue';
import { X } from 'lucide-vue-next';

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  wide: { type: Boolean, default: false },
});
const emit = defineEmits(['close']);
const dialog = ref(null);

function sync() {
  const d = dialog.value;
  if (!d) return;
  if (props.open && !d.open) {
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  } else if (!props.open && d.open) {
    if (typeof d.close === 'function') d.close();
    else d.removeAttribute('open');
  }
}

watch(() => props.open, () => nextTick(sync));
onMounted(sync);

function onCancel(e) {
  e.preventDefault();
  emit('close');
}
function onBackdrop(e) {
  if (e.target === dialog.value) emit('close');
}
</script>

<template>
  <dialog
    ref="dialog"
    :aria-label="title"
    :class="[
      'm-auto w-[calc(100%-2rem)] rounded-3xl border border-cream-200 bg-white p-0 text-charcoal shadow-lift backdrop:bg-evergreen-900/50 backdrop:backdrop-blur-[2px]',
      wide ? 'max-w-3xl' : 'max-w-lg',
    ]"
    @cancel="onCancel"
    @click="onBackdrop"
  >
    <div v-if="open" class="flex max-h-[85vh] flex-col">
      <header class="flex items-start justify-between gap-4 border-b border-cream-200 px-6 py-4">
        <h2 class="text-xl font-semibold">{{ title }}</h2>
        <button class="rounded-full p-1.5 text-moss hover:bg-cream" aria-label="Close" @click="emit('close')">
          <X class="h-5 w-5" aria-hidden="true" />
        </button>
      </header>
      <div class="overflow-y-auto px-6 py-5">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="flex flex-wrap justify-end gap-2 border-t border-cream-200 bg-snow px-6 py-4">
        <slot name="footer" />
      </footer>
    </div>
  </dialog>
</template>
