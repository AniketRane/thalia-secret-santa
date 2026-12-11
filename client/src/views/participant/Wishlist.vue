<script setup>
import { ref, computed, onMounted } from 'vue';
import { Heart, Lock, Save } from 'lucide-vue-next';
import Spinner from '@/components/Spinner.vue';
import { vault, loadMe, loadWishlist, saveWishlist, EMPTY_WISHLIST } from '@/lib/vault.js';
import { toast } from '@/lib/ui.js';

const me = computed(() => vault.me);
const form = ref({ ...EMPTY_WISHLIST });
const loading = ref(true);
const saving = ref(false);
const disabled = computed(() => !me.value.event.wishlistEnabled || me.value.event.status === 'completed');

const FIELDS = [
  { key: 'interests', label: 'Hobbies & interests', hint: 'e.g. trekking, board games, baking, K-dramas', rows: 2, max: 400 },
  { key: 'wishes', label: 'Things I’d love', hint: 'Ideas, favourite brands, flavours or colours', rows: 3, max: 600 },
  { key: 'avoid', label: 'Please avoid', hint: 'Allergies, dislikes, things you already have too many of', rows: 2, max: 400 },
  { key: 'sizes', label: 'Sizes (optional)', hint: 'Only if you’re happy to share — e.g. T-shirt M', rows: 1, max: 120 },
  { key: 'note', label: 'A short note to my Secret Santa', hint: 'Anything else that might help', rows: 2, max: 400 },
];

onMounted(async () => {
  await loadMe().catch(() => {});
  try {
    form.value = await loadWishlist();
  } catch (e) {
    toast.error(e.message);
  } finally {
    loading.value = false;
  }
});

async function save() {
  saving.value = true;
  try {
    const clean = Object.fromEntries(FIELDS.map((f) => [f.key, String(form.value[f.key] || '').slice(0, f.max)]));
    await saveWishlist(clean);
    toast('Wishlist saved. Only your Secret Santa will be able to read it.');
  } catch (e) {
    toast.error(e.message);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5">
    <header>
      <h1 class="flex items-center gap-2 text-3xl font-semibold"><Heart class="h-7 w-7 text-berry" aria-hidden="true" /> My wishlist</h1>
      <p class="mt-1 text-moss">Give your Secret Santa a helping hand. Everything is optional.</p>
    </header>

    <div class="flex gap-3 rounded-2xl bg-pine-50 p-4 text-sm text-pine">
      <Lock class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>
        Your wishlist is stored encrypted. Only <strong>your Secret Santa</strong> can read it — after the draw, when they reveal you as their
        recipient. The organisers can’t see it.
      </p>
    </div>

    <Spinner v-if="loading" block label="Loading your wishlist…" />
    <form v-else class="card card-pad space-y-5" @submit.prevent="save">
      <p v-if="disabled" class="rounded-2xl bg-cream p-3 text-sm text-moss">The wishlist can no longer be edited for this event.</p>
      <div v-for="f in FIELDS" :key="f.key">
        <label :for="`w-${f.key}`" class="label">{{ f.label }}</label>
        <input v-if="f.rows === 1" :id="`w-${f.key}`" v-model="form[f.key]" class="input" :maxlength="f.max" :disabled="disabled" :aria-describedby="`w-${f.key}-hint`" />
        <textarea
          v-else
          :id="`w-${f.key}`"
          v-model="form[f.key]"
          class="input"
          :rows="f.rows"
          :maxlength="f.max"
          :disabled="disabled"
          :aria-describedby="`w-${f.key}-hint`"
        />
        <p :id="`w-${f.key}-hint`" class="hint">{{ f.hint }}</p>
      </div>
      <div class="flex justify-end">
        <button class="btn-primary" :disabled="saving || disabled"><Save class="h-4 w-4" aria-hidden="true" /> {{ saving ? 'Encrypting…' : 'Save wishlist' }}</button>
      </div>
    </form>
  </div>
</template>
