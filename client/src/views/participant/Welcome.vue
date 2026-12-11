<script setup>
import { computed } from 'vue';
import { Sparkles, Gift, EyeOff, CalendarHeart, ShieldCheck } from 'lucide-vue-next';
import EventDetails from '@/components/EventDetails.vue';
import { vault } from '@/lib/vault.js';

const me = computed(() => vault.me);
const drawn = computed(() => ['drawn', 'completed'].includes(me.value.event.status));

const rules = [
  { icon: EyeOff, title: 'Keep it secret', text: 'Don’t tell anyone who you drew — that’s half the fun.' },
  { icon: Gift, title: 'Stick to the budget', text: 'Thoughtful beats expensive. Follow the gift guidelines.' },
  { icon: CalendarHeart, title: 'Bring it on the day', text: 'Wrap your gift and bring it to the exchange.' },
];
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-6">
    <section class="card card-pad text-center">
      <Sparkles class="mx-auto h-10 w-10 text-gold" aria-hidden="true" />
      <h1 class="mt-3 text-3xl font-semibold">Welcome, {{ me.participant.name.split(' ')[0] }}!</h1>
      <p class="mt-2 text-moss">
        You’re in for <strong class="text-charcoal">{{ me.event.title }}</strong> at
        {{ me.event.organisationName }}{{ me.event.organisationName?.endsWith('.') ? '' : '.' }}
        <template v-if="!drawn">We’ll email you when the draw is ready.</template>
      </p>
    </section>

    <section class="grid gap-3 sm:grid-cols-3" aria-label="The rules">
      <div v-for="r in rules" :key="r.title" class="card p-5">
        <component :is="r.icon" class="h-6 w-6 text-berry" aria-hidden="true" />
        <h2 class="mt-3 font-sans text-sm font-semibold text-evergreen">{{ r.title }}</h2>
        <p class="mt-1 text-sm text-moss">{{ r.text }}</p>
      </div>
    </section>

    <EventDetails :event="me.event" />

    <p class="flex items-start gap-2 text-xs text-moss">
      <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      Your assignment is stored encrypted. Sign in with your work email on any device to see it — the organisers never can.
    </p>

    <div class="flex flex-wrap justify-end gap-2">
      <RouterLink v-if="me.event.wishlistEnabled && !drawn" to="/app/wishlist" class="btn-secondary">Write my wishlist</RouterLink>
      <RouterLink to="/app" class="btn-primary">Go to my page</RouterLink>
    </div>
  </div>
</template>
