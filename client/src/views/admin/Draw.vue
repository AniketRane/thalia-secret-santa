<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Shuffle, ShieldCheck, CheckCircle2, AlertTriangle, Send, RotateCcw, Lock, Flag, Hourglass } from 'lucide-vue-next';
import Modal from '@/components/Modal.vue';
import Spinner from '@/components/Spinner.vue';
import StatCard from '@/components/StatCard.vue';
import { get, post } from '@/lib/api.js';
import { loadEvents } from '@/lib/admin.js';
import { formatDate, toast } from '@/lib/ui.js';

const route = useRoute();
const data = ref(null);
const confirmOpen = ref(false);
const confirmText = ref('');
const running = ref(false);
const resetOpen = ref(false);
const resetText = ref('');
const notifying = ref(false);
const completeOpen = ref(false);

async function load() {
  try {
    data.value = await get(`/api/admin/events/${route.params.id}/draw`);
  } catch (e) {
    toast.error(e.message);
  }
}
watch(() => route.params.id, load, { immediate: true });

const e = computed(() => data.value?.event);
const drawn = computed(() => ['drawn', 'completed'].includes(e.value?.status));

async function runDraw() {
  running.value = true;
  try {
    const res = await post(`/api/admin/events/${e.value.id}/draw`, { confirm: confirmText.value });
    confirmOpen.value = false;
    confirmText.value = '';
    toast(`The draw is done! ${res.participantCount} participants each have a recipient.`);
    await Promise.all([load(), loadEvents()]);
  } catch (err) {
    toast.error(err.message);
    await load();
  } finally {
    running.value = false;
  }
}

async function notify() {
  notifying.value = true;
  try {
    const res = await post(`/api/admin/events/${e.value.id}/notify-draw-ready`);
    toast(res.queued ? `Emailed ${res.queued} participant${res.queued === 1 ? '' : 's'} that the draw is ready.` : 'Everyone has already been notified.');
    await load();
  } catch (err) {
    toast.error(err.message);
  } finally {
    notifying.value = false;
  }
}

async function resetDraw() {
  try {
    await post(`/api/admin/events/${e.value.id}/draw/reset`, { confirm: resetText.value });
    resetOpen.value = false;
    resetText.value = '';
    toast('The draw was reset. Participants have been told; you can run a new draw.');
    await Promise.all([load(), loadEvents()]);
  } catch (err) {
    toast.error(err.message);
  }
}

async function complete() {
  try {
    await post(`/api/admin/events/${e.value.id}/complete`);
    completeOpen.value = false;
    toast('Event marked as completed. Messaging is now closed.');
    await Promise.all([load(), loadEvents()]);
  } catch (err) {
    toast.error(err.message);
  }
}
</script>

<template>
  <Spinner v-if="!data" block />
  <div v-else class="space-y-6">
    <section class="card overflow-hidden">
      <div class="bg-festive px-6 py-8 text-white sm:px-9">
        <div class="flex flex-wrap items-center justify-between gap-6">
          <div class="max-w-xl">
            <p class="eyebrow !text-gold">{{ drawn ? 'Draw complete' : 'The draw' }}</p>
            <h1 class="mt-2 text-3xl font-semibold !text-white">
              <template v-if="!drawn">Ready when you are</template>
              <template v-else>{{ e.drawnParticipantCount }} participants, {{ e.drawnParticipantCount }} secret pairings</template>
            </h1>
            <p class="mt-2 text-white/80">
              <template v-if="!drawn">The draw pairs everyone on the participant list with someone else, at random, and encrypts each result for its owner.</template>
              <template v-else>Drawn {{ formatDate(e.drawnAt) }}. The pairings are encrypted — nobody, including you, can look them up.</template>
            </p>
          </div>
          <span class="grid h-20 w-20 place-items-center rounded-3xl bg-white/10 ring-1 ring-white/15">
            <component :is="drawn ? Lock : Shuffle" class="h-10 w-10 text-gold" aria-hidden="true" />
          </span>
        </div>
      </div>

      <div class="card-pad space-y-5">
        <template v-if="!drawn">
          <div class="grid gap-4 sm:grid-cols-3">
            <StatCard label="Will be included" :value="data.eligibleCount" :icon="CheckCircle2" tone="pine" />
            <StatCard label="Not signed in yet (still included)" :value="data.unverifiedCount" :icon="Hourglass" tone="gold" />
            <StatCard label="Invited" :value="data.stats.invited" tone="evergreen" />
          </div>
          <ul class="space-y-2 text-sm">
            <li class="flex gap-2"><ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-pine" aria-hidden="true" /> Nobody draws themselves; everyone gives and receives exactly once.</li>
            <li class="flex gap-2"><ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-pine" aria-hidden="true" /> Results are never shown to organisers, never stored in plain text, never logged.</li>
            <li class="flex gap-2"><AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" /> Everyone on the list is included, even if they haven’t signed in yet — they’ll see their recipient when they do. After the draw, participants can’t be added, edited or removed.</li>
          </ul>
          <div v-if="data.reasons.length" class="rounded-2xl bg-gold-100 p-4 text-sm text-gold-700" role="status">
            <p class="font-semibold">Not ready to draw yet:</p>
            <ul class="mt-1 list-disc pl-5">
              <li v-for="r in data.reasons" :key="r">{{ r }}</li>
            </ul>
          </div>
          <div class="flex justify-end">
            <button class="btn-primary px-7 py-3" :disabled="!data.canDraw" @click="confirmOpen = true"><Shuffle class="h-5 w-5" aria-hidden="true" /> Run the draw…</button>
          </div>
        </template>

        <template v-else>
          <div class="grid gap-4 sm:grid-cols-3">
            <StatCard label="Have drawn" :value="data.stats.drawn" :total="data.stats.includedInDraw" tone="pine" />
            <StatCard label="Yet to draw" :value="data.stats.yetToDraw" tone="berry" />
            <StatCard label="Messages reported" :value="Object.values(data.stats.reports).reduce((a, b) => a + b, 0)" :icon="Flag" tone="gold" />
          </div>
          <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cream/70 p-4">
            <p class="text-sm">
              <template v-if="e.drawReadyNotifiedAt">Participants were emailed {{ formatDate(e.drawReadyNotifiedAt) }}.</template>
              <template v-else>Let everyone know their recipient is waiting.</template>
            </p>
            <button v-if="e.status === 'drawn'" class="btn-primary" :disabled="notifying" @click="notify">
              <Send class="h-4 w-4" aria-hidden="true" /> {{ e.drawReadyNotifiedAt ? 'Notify anyone not yet emailed' : 'Email participants: draw is ready' }}
            </button>
          </div>
          <div v-if="e.status === 'drawn'" class="flex flex-wrap justify-end gap-2">
            <button class="btn-secondary" @click="completeOpen = true">Mark event as completed</button>
          </div>
        </template>
      </div>
    </section>

    <section v-if="e.status === 'drawn'" class="card card-pad border-berry/20">
      <h2 class="flex items-center gap-2 text-lg font-semibold"><RotateCcw class="h-5 w-5 text-berry" aria-hidden="true" /> Reset the draw</h2>
      <p class="mt-2 text-sm text-moss">
        Exceptional use only — e.g. someone was left out by mistake. A reset deletes every encrypted assignment and all messages, and emails
        participants. To protect secrecy, it’s only possible while <strong>nobody</strong> has revealed their recipient.
      </p>
      <button class="btn-danger mt-4" :disabled="!data.canReset" @click="resetOpen = true">Reset draw…</button>
      <p v-if="!data.canReset" class="hint">Reset is no longer possible because at least one participant has revealed their recipient.</p>
    </section>

    <Modal :open="confirmOpen" title="Run the Secret Santa draw?" @close="confirmOpen = false">
      <div class="space-y-3 text-sm">
        <p>
          <strong>{{ data.eligibleCount }}</strong> participants will be paired at random.
          <template v-if="data.unverifiedCount"><strong>{{ data.unverifiedCount }}</strong> of them haven’t signed in yet; they’ll see their recipient when they do.</template>
        </p>
        <p>This can’t be undone once anyone reveals their recipient, and the participant list will be locked.</p>
        <div>
          <label for="confirm-title" class="label">Type the event title to confirm: <span class="font-mono text-berry-700">{{ e.title }}</span></label>
          <input id="confirm-title" v-model="confirmText" class="input" autocomplete="off" />
        </div>
      </div>
      <template #footer>
        <button class="btn-secondary" @click="confirmOpen = false">Cancel</button>
        <button class="btn-primary" :disabled="running || confirmText.trim() !== e.title.trim()" @click="runDraw">
          {{ running ? 'Drawing & encrypting…' : 'Run the draw' }}
        </button>
      </template>
    </Modal>

    <Modal :open="resetOpen" title="Reset the draw?" @close="resetOpen = false">
      <div class="space-y-3 text-sm">
        <p>All encrypted assignments and messages for this event will be permanently deleted and participants will be emailed.</p>
        <label for="reset-confirm" class="label">Type <span class="font-mono text-berry-700">RESET {{ e.title }}</span> to confirm</label>
        <input id="reset-confirm" v-model="resetText" class="input" autocomplete="off" />
      </div>
      <template #footer>
        <button class="btn-secondary" @click="resetOpen = false">Cancel</button>
        <button class="btn-danger" :disabled="resetText.trim() !== `RESET ${e.title.trim()}`" @click="resetDraw">Reset draw</button>
      </template>
    </Modal>

    <Modal :open="completeOpen" title="Mark as completed?" @close="completeOpen = false">
      <p class="text-sm">Messaging will close. Participants can still view their recipient and message history.</p>
      <template #footer>
        <button class="btn-secondary" @click="completeOpen = false">Cancel</button>
        <button class="btn-green" @click="complete">Mark completed</button>
      </template>
    </Modal>
  </div>
</template>
