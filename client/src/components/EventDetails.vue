<script setup>
import { computed } from 'vue';
import { CalendarHeart, Wallet, MapPin, ScrollText, ShieldCheck } from 'lucide-vue-next';
import { REPO_URL } from '@/lib/ui.js';
import { formatLongDate, formatDate, formatBudget } from '@/lib/ui.js';

const props = defineProps({ event: { type: Object, required: true } });
const budget = computed(() => formatBudget(props.event.budget));
const rows = computed(() =>
  [
    props.event.exchangeAt && { icon: CalendarHeart, label: 'Gift exchange', value: `${formatLongDate(props.event.exchangeAt)}`, sub: formatDate(props.event.exchangeAt) },
    budget.value && { icon: Wallet, label: 'Budget', value: budget.value },
    props.event.location && { icon: MapPin, label: 'Where', value: props.event.location },
  ].filter(Boolean),
);
</script>

<template>
  <section class="card card-pad" aria-labelledby="event-details-title">
    <h2 id="event-details-title" class="text-xl font-semibold">The details</h2>
    <dl v-if="rows.length" class="mt-4 grid gap-4 sm:grid-cols-3">
      <div v-for="r in rows" :key="r.label" class="flex gap-3">
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold-100 text-gold-700">
          <component :is="r.icon" class="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <dt class="text-xs font-semibold uppercase tracking-wide text-moss">{{ r.label }}</dt>
          <dd class="font-semibold text-evergreen">{{ r.value }}</dd>
        </div>
      </div>
    </dl>
    <p v-if="event.description" class="mt-5 whitespace-pre-line text-[15px] leading-relaxed text-charcoal">{{ event.description }}</p>
    <div v-if="event.guidelines" class="mt-5 rounded-2xl bg-cream/70 p-4">
      <h3 class="flex items-center gap-2 font-sans text-sm font-semibold text-evergreen">
        <ScrollText class="h-4 w-4" aria-hidden="true" /> Gift guidelines
      </h3>
      <p class="mt-2 whitespace-pre-line text-sm leading-relaxed">{{ event.guidelines }}</p>
    </div>
    <div class="mt-5 rounded-2xl border border-gold/40 bg-gold-100/40 p-4">
      <h3 class="flex items-center gap-2 font-sans text-sm font-semibold text-evergreen">
        <ShieldCheck class="h-4 w-4" aria-hidden="true" /> A fair draw, guaranteed
      </h3>
      <p class="mt-2 text-sm leading-relaxed">
        Names are matched by a computer using cryptographically secure randomness: every possible pairing is equally
        likely, and nobody can draw themselves. No one, not even the organisers, can pick, influence or look up who
        got whom: each match is encrypted so only the person who drew it can read it.
      </p>
      <p class="mt-2 text-sm leading-relaxed">
        Don't just take our word for it: the app is open source, so anyone can read exactly how the draw works on
        <a :href="REPO_URL" target="_blank" rel="noopener noreferrer" class="link">GitHub</a>.
      </p>
    </div>
  </section>
</template>
