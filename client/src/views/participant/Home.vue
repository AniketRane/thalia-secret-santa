<script setup>
import { ref, computed, onMounted } from 'vue';
import { Gift, CheckCircle2, Circle, ShieldCheck, MessagesSquare, Heart } from 'lucide-vue-next';
import Countdown from '@/components/Countdown.vue';
import EventDetails from '@/components/EventDetails.vue';
import { vault, loadMe, privateKey, decryptAssignment, syncProfileIfNeeded, refreshUnread } from '@/lib/vault.js';
import { formatDate } from '@/lib/ui.js';

const me = computed(() => vault.me);
const event = computed(() => me.value.event);
const status = computed(() => event.value.status);
const drawn = computed(() => status.value === 'drawn' || status.value === 'completed');
const included = computed(() => me.value.assignmentAvailable);
const unlocked = ref(false);
const unread = computed(() => vault.unread);

onMounted(async () => {
  await loadMe().catch(() => {});
  unlocked.value = Boolean(await privateKey().catch(() => null));
  if (unlocked.value && included.value && status.value === 'drawn') {
    try {
      await decryptAssignment();
      await syncProfileIfNeeded();
      await refreshUnread();
    } catch {
      /* shown on the relevant pages */
    }
  }
});

const firstName = computed(() => me.value.participant.name.split(' ')[0]);
const totalUnread = computed(() => unread.value.giving + unread.value.receiving);
</script>

<template>
  <div class="space-y-6">
    <!-- Hero -->
    <section class="bg-festive relative overflow-hidden rounded-3xl p-6 text-white shadow-lift sm:p-9">
      <div class="relative z-10 grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p class="eyebrow !text-gold">{{ event.organisationName }}</p>
          <h1 class="mt-2 text-3xl font-semibold !text-white sm:text-4xl">Merry Christmas, {{ firstName }}!</h1>
          <p class="mt-2 text-white/80">{{ event.title }}</p>
        </div>
        <div v-if="event.exchangeAt && status !== 'completed'">
          <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-white/70">Gift exchange in</p>
          <Countdown :to="event.exchangeAt" light />
        </div>
      </div>
      <svg class="absolute -right-6 -bottom-10 h-48 w-48 text-white/[0.06]" viewBox="0 0 100 100" aria-hidden="true">
        <path fill="currentColor" d="M50 2l10 22 24 3-18 16 5 24-21-12-21 12 5-24L16 27l24-3z" />
      </svg>
    </section>

    <!-- Primary status -->
    <section class="card card-pad" aria-labelledby="status-title">
      <template v-if="!drawn">
        <h2 id="status-title" class="text-2xl font-semibold">You’re in! Now we wait for the draw.</h2>
        <p class="mt-2 text-moss">
          The organisers will run the draw
          <template v-if="event.drawOpensAt">from <strong class="text-charcoal">{{ formatDate(event.drawOpensAt) }}</strong></template>
          <template v-else>soon</template>. We’ll email you when your recipient is ready to be revealed.
        </p>
        <ul class="mt-6 grid gap-3 sm:grid-cols-3">
          <li class="flex items-center gap-3 rounded-2xl bg-pine-50 p-4 text-sm font-semibold text-pine">
            <CheckCircle2 class="h-5 w-5" aria-hidden="true" /> Email verified
          </li>
          <li class="flex items-center gap-3 rounded-2xl bg-pine-50 p-4 text-sm font-semibold text-pine">
            <CheckCircle2 class="h-5 w-5" aria-hidden="true" /> On the list
          </li>
          <li class="flex items-center gap-3 rounded-2xl bg-cream p-4 text-sm font-semibold text-moss">
            <Circle class="h-5 w-5" aria-hidden="true" /> Waiting for the draw
          </li>
        </ul>
        <RouterLink v-if="event.wishlistEnabled" to="/app/wishlist" class="btn-secondary mt-6">
          <Heart class="h-4 w-4 text-berry" aria-hidden="true" /> Add hints to my wishlist
        </RouterLink>
      </template>

      <template v-else-if="!included">
        <h2 id="status-title" class="text-2xl font-semibold">The draw has been made</h2>
        <p class="mt-2 text-moss">
          You weren’t included in this draw — usually because joining wasn’t finished in time. Please contact the organisers if you think this is a
          mistake.
        </p>
      </template>

      <template v-else>
        <div class="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 id="status-title" class="text-2xl font-semibold">
              {{ me.participant.hasRevealed ? 'Your recipient is waiting for their gift' : 'The draw is done — your recipient awaits!' }}
            </h2>
            <p class="mt-2 text-moss">
              <template v-if="me.participant.hasRevealed">You can look at your recipient (and their wishlist) any time. It will never change.</template>
              <template v-else>Unwrap the name of the person you’ll be buying a gift for. Only you can see it.</template>
            </p>
            <p v-if="event.drawClosesAt && !me.participant.hasRevealed" class="mt-1 text-sm text-moss">
              Please reveal by <strong class="text-charcoal">{{ formatDate(event.drawClosesAt) }}</strong>.
            </p>
          </div>
          <RouterLink to="/app/reveal" class="btn-primary shrink-0 px-7 py-3.5 text-base">
            <Gift class="h-5 w-5" aria-hidden="true" />
            {{ me.participant.hasRevealed ? 'View my recipient' : 'Reveal my recipient' }}
          </RouterLink>
        </div>
      </template>
    </section>

    <!-- Messages -->
    <section v-if="drawn && included && event.messagingEnabled && unlocked" class="card card-pad flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-start gap-4">
        <span class="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-berry-50 text-berry">
          <MessagesSquare class="h-6 w-6" aria-hidden="true" />
        </span>
        <div>
          <h2 class="text-lg font-semibold">Anonymous messages</h2>
          <p class="text-sm text-moss">
            <template v-if="totalUnread">You have <strong class="text-berry-700">{{ totalUnread }} unread</strong> {{ totalUnread === 1 ? 'message' : 'messages' }}.</template>
            <template v-else>Ask your recipient a question, or reply to your Secret Santa.</template>
          </p>
        </div>
      </div>
      <RouterLink to="/app/messages" class="btn-secondary shrink-0">Open messages</RouterLink>
    </section>

    <EventDetails :event="event" />

    <section class="grid gap-4 sm:grid-cols-2" aria-label="How it works">
      <div class="card card-pad">
        <span class="eyebrow">My recipient</span>
        <p class="mt-2 text-[15px]">The person <strong>you</strong> are buying a gift for. You’ll see their name when you reveal.</p>
      </div>
      <div class="card card-pad">
        <span class="eyebrow">My Secret Santa</span>
        <p class="mt-2 text-[15px]">The person buying a gift <strong>for you</strong>. Their identity stays a mystery until the exchange.</p>
      </div>
    </section>

    <p class="flex items-start gap-2 text-xs text-moss">
      <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      Your assignment is stored encrypted and opens only when you’re signed in. The organisers can see whether you’ve revealed it — never who you drew.
    </p>
  </div>
</template>
