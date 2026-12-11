<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Users, MailCheck, Gift, Hourglass, KeyRound, AlertTriangle, Send, Shuffle, Flag, History, UserPlus } from 'lucide-vue-next';
import StatCard from '@/components/StatCard.vue';
import Countdown from '@/components/Countdown.vue';
import Spinner from '@/components/Spinner.vue';
import EmptyState from '@/components/EmptyState.vue';
import { get, post } from '@/lib/api.js';
import { loadEvents } from '@/lib/admin.js';
import { formatDate, relativeTime, toast } from '@/lib/ui.js';

const route = useRoute();
const data = ref(null);
const busy = ref(false);

async function load() {
  try {
    data.value = await get(`/api/admin/events/${route.params.id}/dashboard`);
  } catch (e) {
    toast.error(e.message);
  }
}
watch(() => route.params.id, load, { immediate: true });

const e = computed(() => data.value?.event);
const s = computed(() => data.value?.stats);
const reportsTotal = computed(() => Object.values(s.value?.reports ?? {}).reduce((a, b) => a + b, 0));
const drawn = computed(() => ['drawn', 'completed'].includes(e.value?.status));

const nextMilestone = computed(() => {
  const now = Date.now();
  const items = [
    e.value?.drawOpensAt && { label: 'Draw opens', at: e.value.drawOpensAt },
    e.value?.drawClosesAt && { label: 'Reveal deadline', at: e.value.drawClosesAt },
    e.value?.exchangeAt && { label: 'Gift exchange', at: e.value.exchangeAt },
  ].filter((x) => x && new Date(x.at).getTime() > now);
  return items.sort((a, b) => new Date(a.at) - new Date(b.at))[0] ?? null;
});

async function openEvent() {
  busy.value = true;
  try {
    const res = await post(`/api/admin/events/${e.value.id}/open`);
    toast(`Event opened — ${res.invited} invitation${res.invited === 1 ? '' : 's'} queued.`);
    await Promise.all([load(), loadEvents()]);
  } catch (err) {
    toast.error(err.message);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Spinner v-if="!data" block />
  <div v-else class="space-y-6">
    <div v-if="data.mail.providerAuthProblem" class="flex gap-3 rounded-2xl border border-berry/30 bg-berry-50 p-4 text-sm text-berry-700" role="alert">
      <AlertTriangle class="h-5 w-5 shrink-0" aria-hidden="true" />
      Resend rejected our credentials recently. Check RESEND_API_KEY and that the sender domain is verified, then resend failed invitations.
    </div>

    <!-- Next step banner -->
    <section class="card card-pad flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
      <div>
        <p class="eyebrow">Next step</p>
        <template v-if="e.status === 'draft'">
          <h2 class="mt-1 text-2xl font-semibold">Add participants, then open the event</h2>
          <p class="mt-1 text-moss">Opening sends everyone a branded invitation to verify their email.</p>
        </template>
        <template v-else-if="e.status === 'open'">
          <h2 class="mt-1 text-2xl font-semibold">{{ s.invited }} participants ready for the draw</h2>
          <p class="mt-1 text-moss">Everyone on the list is included — no need to wait for people to sign in. {{ s.verified }} of {{ s.invited }} have verified so far.</p>
        </template>
        <template v-else-if="e.status === 'drawn'">
          <h2 class="mt-1 text-2xl font-semibold">{{ s.drawn }} of {{ s.includedInDraw }} have revealed their recipient</h2>
          <p class="mt-1 text-moss">
            Drawn {{ formatDate(e.drawnAt) }}.
            <template v-if="!e.drawReadyNotifiedAt">Participants haven’t been emailed that the draw is ready yet.</template>
          </p>
        </template>
        <template v-else>
          <h2 class="mt-1 text-2xl font-semibold">This event is complete</h2>
          <p class="mt-1 text-moss">Completed {{ formatDate(e.completedAt) }}. Participants can still view their assignment.</p>
        </template>
      </div>
      <div class="flex flex-wrap gap-2">
        <template v-if="e.status === 'draft'">
          <RouterLink :to="{ name: 'admin-participants', params: { id: e.id } }" class="btn-secondary"><UserPlus class="h-4 w-4" aria-hidden="true" /> Participants</RouterLink>
          <button class="btn-primary" :disabled="busy || !s.invited" @click="openEvent"><Send class="h-4 w-4" aria-hidden="true" /> Open &amp; send invitations</button>
        </template>
        <template v-else-if="e.status === 'open'">
          <RouterLink :to="{ name: 'admin-comms', params: { id: e.id } }" class="btn-secondary">Send reminders</RouterLink>
          <RouterLink :to="{ name: 'admin-draw', params: { id: e.id } }" class="btn-primary"><Shuffle class="h-4 w-4" aria-hidden="true" /> Go to draw</RouterLink>
        </template>
        <template v-else-if="e.status === 'drawn'">
          <RouterLink :to="{ name: 'admin-draw', params: { id: e.id } }" class="btn-primary">{{ e.drawReadyNotifiedAt ? 'Draw status' : 'Notify participants' }}</RouterLink>
        </template>
      </div>
    </section>

    <!-- Stats -->
    <section class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Participation">
      <StatCard label="Invited" :value="s.invited" :icon="Users" tone="evergreen" />
      <StatCard label="Email verified" :value="s.verified" :total="s.invited" :icon="MailCheck" tone="gold" />
      <StatCard v-if="!drawn" label="In the draw" :value="s.invited" :icon="KeyRound" tone="pine" />
      <StatCard v-else label="Have drawn" :value="s.drawn" :total="s.includedInDraw" :icon="Gift" tone="pine" />
      <StatCard label="Yet to draw" :value="s.yetToDraw" :icon="Hourglass" tone="berry" />
    </section>

    <div class="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
      <section class="card card-pad space-y-4">
        <h2 class="text-xl font-semibold">Timeline</h2>
        <div v-if="nextMilestone" class="rounded-2xl bg-cream/70 p-4">
          <p class="text-sm font-semibold text-moss">{{ nextMilestone.label }} · {{ formatDate(nextMilestone.at) }}</p>
          <Countdown :to="nextMilestone.at" class="mt-3" />
        </div>
        <dl class="space-y-2 text-sm">
          <div class="flex justify-between gap-4"><dt class="text-moss">Draw opens</dt><dd class="font-semibold">{{ formatDate(e.drawOpensAt) ?? 'Any time' }}</dd></div>
          <div class="flex justify-between gap-4"><dt class="text-moss">Reveal by</dt><dd class="font-semibold">{{ formatDate(e.drawClosesAt) ?? '—' }}</dd></div>
          <div class="flex justify-between gap-4"><dt class="text-moss">Gift exchange</dt><dd class="font-semibold">{{ formatDate(e.exchangeAt) ?? '—' }}</dd></div>
        </dl>
        <div v-if="s.invitationFailures || reportsTotal" class="space-y-2">
          <p v-if="s.invitationFailures" class="flex items-center gap-2 rounded-xl bg-berry-50 p-3 text-sm text-berry-700">
            <AlertTriangle class="h-4 w-4" aria-hidden="true" /> {{ s.invitationFailures }} invitation(s) failed to deliver.
            <RouterLink :to="{ name: 'admin-participants', params: { id: e.id } }" class="link ml-auto">Review</RouterLink>
          </p>
          <p v-if="reportsTotal" class="flex items-center gap-2 rounded-xl bg-gold-100 p-3 text-sm text-gold-700">
            <Flag class="h-4 w-4" aria-hidden="true" /> {{ reportsTotal }} message(s) reported by participants. Contents stay private; consider reaching out to the
            team or pausing messaging in settings.
          </p>
        </div>
      </section>

      <section class="card card-pad">
        <div class="flex items-center justify-between">
          <h2 class="text-xl font-semibold">Recent activity</h2>
          <RouterLink :to="{ name: 'admin-activity', params: { id: e.id } }" class="link text-sm">View all</RouterLink>
        </div>
        <EmptyState v-if="!data.activity.length" title="Nothing yet" :icon="History" class="mt-4">Admin actions will appear here.</EmptyState>
        <ol v-else class="mt-4 space-y-3">
          <li v-for="a in data.activity" :key="a.id" class="flex gap-3 text-sm">
            <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-gold" aria-hidden="true" />
            <div class="min-w-0">
              <p>
                <strong class="text-evergreen">{{ a.adminName }}</strong> · {{ a.description.toLowerCase() }}<template v-if="a.targetName">: {{ a.targetName }}</template
                ><template v-if="a.meta.count !== undefined"> ({{ a.meta.count }})</template>
              </p>
              <time class="text-xs text-moss" :datetime="a.at">{{ relativeTime(a.at) }}</time>
            </div>
          </li>
        </ol>
      </section>
    </div>
  </div>
</template>
