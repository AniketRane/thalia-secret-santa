<script setup>
import { ref, computed, onMounted, nextTick } from 'vue';
import { Gift, Hourglass, MessagesSquare, Heart, AlertTriangle } from 'lucide-vue-next';
import GiftBox from '@/components/GiftBox.vue';
import Snowfall from '@/components/Snowfall.vue';
import Spinner from '@/components/Spinner.vue';
import WishlistView from '@/components/WishlistView.vue';
import { vault, loadMe, decryptAssignment, markRevealed, fetchThread } from '@/lib/vault.js';
import { reducedMotion, formatDate } from '@/lib/ui.js';

const me = computed(() => vault.me);
const state = ref('loading'); // loading | waiting | excluded | ready | revealed | error
const opened = ref(false);
const recipientName = ref('');
const profile = ref(null);
const error = ref('');
const nameHeading = ref(null);

onMounted(async () => {
  await loadMe().catch(() => {});
  const e = me.value.event;
  if (e.status !== 'drawn' && e.status !== 'completed') return (state.value = 'waiting');
  if (!me.value.assignmentAvailable) return (state.value = 'excluded');
  try {
    const a = await decryptAssignment();
    recipientName.value = a.recipient.name;
    if (me.value.participant.hasRevealed) {
      opened.value = true;
      state.value = 'revealed';
      loadProfile();
    } else state.value = 'ready';
  } catch (err) {
    error.value = err.message;
    state.value = 'error';
  }
});

async function loadProfile() {
  if (!me.value.event.wishlistEnabled) return;
  try {
    profile.value = (await fetchThread('giving')).profile;
  } catch {
    profile.value = null;
  }
}

async function reveal() {
  opened.value = true;
  await markRevealed().catch(() => {});
  setTimeout(
    async () => {
      state.value = 'revealed';
      loadProfile();
      await nextTick();
      nameHeading.value?.focus();
    },
    reducedMotion.value ? 0 : 1100,
  );
}
</script>

<template>
  <div>
    <Spinner v-if="state === 'loading'" block label="Unwrapping securely…" />

    <section v-else-if="state === 'waiting'" class="card card-pad mx-auto max-w-xl text-center">
      <Hourglass class="mx-auto h-12 w-12 text-gold" aria-hidden="true" />
      <h1 class="mt-4 text-2xl font-semibold">The draw hasn’t happened yet</h1>
      <p class="mt-2 text-moss">
        Your recipient will appear here once the organisers run the draw<template v-if="me.event.drawOpensAt">
          (planned for {{ formatDate(me.event.drawOpensAt) }})</template
        >. We’ll email you.
      </p>
      <RouterLink to="/app" class="btn-secondary mt-6">Back home</RouterLink>
    </section>

    <section v-else-if="state === 'excluded'" class="card card-pad mx-auto max-w-xl text-center">
      <AlertTriangle class="mx-auto h-12 w-12 text-gold" aria-hidden="true" />
      <h1 class="mt-4 text-2xl font-semibold">You’re not in this draw</h1>
      <p class="mt-2 text-moss">It looks like joining wasn’t finished before the draw. Please contact the organisers.</p>
    </section>

    <section v-else-if="state === 'error'" class="card card-pad mx-auto max-w-xl text-center" role="alert">
      <AlertTriangle class="mx-auto h-12 w-12 text-berry" aria-hidden="true" />
      <h1 class="mt-4 text-2xl font-semibold">We couldn’t open your assignment</h1>
      <p class="mt-2 text-moss">{{ error }}</p>
      <p class="mt-2 text-sm text-moss">Try signing out and back in. If it keeps happening, please contact the organisers.</p>
      <RouterLink to="/app" class="btn-secondary mt-6">Back to home</RouterLink>
    </section>

    <template v-else>
      <section class="bg-festive relative overflow-hidden rounded-3xl px-6 py-10 text-center text-white shadow-lift sm:py-14">
        <Snowfall :density="50" />
        <div class="relative z-10 flex flex-col items-center">
          <p class="eyebrow !text-gold">{{ me.event.title }}</p>
          <div class="mt-16 mb-6"><GiftBox :open="opened" :size="200" /></div>

          <template v-if="state === 'ready'">
            <h1 class="text-3xl font-semibold !text-white sm:text-4xl">Who will you surprise?</h1>
            <p class="mt-2 max-w-md text-white/80">Make sure nobody is peeking over your shoulder…</p>
            <button class="btn-primary mt-7 px-8 py-3.5 text-base" :disabled="opened" @click="reveal">
              <Gift class="h-5 w-5" aria-hidden="true" /> {{ opened ? 'Unwrapping…' : 'Reveal my recipient' }}
            </button>
          </template>

          <div v-else class="animate-fade-up" aria-live="polite">
            <p class="text-sm font-semibold uppercase tracking-[0.18em] text-gold">My recipient is</p>
            <h1 ref="nameHeading" tabindex="-1" class="mt-2 text-4xl font-semibold !text-white outline-none sm:text-6xl" data-testid="recipient-name">
              {{ recipientName }}
            </h1>
            <p class="mx-auto mt-4 max-w-md text-white/80">
              You’re their Secret Santa! Keep it to yourself — they won’t find out it’s you.
            </p>
          </div>
        </div>
      </section>

      <div v-if="state === 'revealed'" class="mt-6 grid gap-6 md:grid-cols-[1.4fr_1fr]">
        <section v-if="me.event.wishlistEnabled" class="card card-pad" aria-labelledby="wishlist-title">
          <h2 id="wishlist-title" class="flex items-center gap-2 text-xl font-semibold">
            <Heart class="h-5 w-5 text-berry" aria-hidden="true" /> {{ recipientName.split(' ')[0] }}’s wishlist
          </h2>
          <div class="mt-4">
            <WishlistView :data="profile">
              {{ recipientName.split(' ')[0] }} hasn’t shared any hints yet. They appear here automatically once they do — or ask them in a message!
            </WishlistView>
          </div>
        </section>
        <section class="card card-pad">
          <h2 class="text-xl font-semibold">Need a hint?</h2>
          <p class="mt-2 text-sm text-moss">
            Send {{ recipientName.split(' ')[0] }} an anonymous message. They’ll see it from “Your Secret Santa” — never your name.
          </p>
          <RouterLink v-if="me.event.messagingEnabled && me.event.status === 'drawn'" to="/app/messages?tab=giving" class="btn-green mt-5">
            <MessagesSquare class="h-4 w-4" aria-hidden="true" /> Message my recipient
          </RouterLink>
          <p v-else class="mt-4 text-sm text-moss">Messaging is closed for this event.</p>
        </section>
      </div>
    </template>
  </div>
</template>
