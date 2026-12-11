<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { BellRing, Megaphone, Eye, Send, Inbox, RefreshCw } from 'lucide-vue-next';
import Modal from '@/components/Modal.vue';
import EmptyState from '@/components/EmptyState.vue';
import { get, post, qs } from '@/lib/api.js';
import { formatDate, relativeTime, toast } from '@/lib/ui.js';

const route = useRoute();
const eventId = computed(() => route.params.id);

const REMINDERS = [
  { type: 'not_verified', title: 'Haven’t verified their email', text: 'Sends a fresh invitation link.' },
  { type: 'not_revealed', title: 'Haven’t revealed their recipient', text: 'Nudges them to sign in and unwrap.' },
];
const reminderInfo = ref({});
const previewing = ref(null); // { kind: 'reminder', type, template } | { kind: 'announcement' }
const sending = ref(false);

async function loadReminders() {
  const entries = await Promise.all(
    REMINDERS.map(async (r) => [r.type, await get(`/api/admin/events/${eventId.value}/reminders?type=${r.type}`).catch(() => null)]),
  );
  reminderInfo.value = Object.fromEntries(entries);
}

const emails = ref([]);
async function loadEmails() {
  emails.value = (await get(`/api/admin/events/${eventId.value}/emails`).catch(() => ({ emails: [] }))).emails;
}

watch(
  eventId,
  () => {
    loadReminders();
    loadEmails();
  },
  { immediate: true },
);

async function sendReminder(type) {
  sending.value = true;
  try {
    const res = await post(`/api/admin/events/${eventId.value}/reminders`, { type });
    toast(`${res.queued} reminder${res.queued === 1 ? '' : 's'} queued${res.skippedCoolingDown ? ` · ${res.skippedCoolingDown} skipped (recently reminded)` : ''}.`);
    previewing.value = null;
    await Promise.all([loadReminders(), loadEmails()]);
  } catch (e) {
    toast.error(e.message);
  } finally {
    sending.value = false;
  }
}

/* announcements */
const ann = ref({ subject: '', message: '', audience: 'all' });
const audienceCount = ref(null);
watch(
  () => [ann.value.audience, eventId.value],
  async () => {
    audienceCount.value = (await get(`/api/admin/events/${eventId.value}/announcement/audience?audience=${ann.value.audience}`).catch(() => null))?.count ?? null;
  },
  { immediate: true },
);
async function sendAnnouncement() {
  sending.value = true;
  try {
    const res = await post(`/api/admin/events/${eventId.value}/announcement`, ann.value);
    toast(`Announcement queued for ${res.queued} participant${res.queued === 1 ? '' : 's'}.`);
    ann.value = { subject: '', message: '', audience: 'all' };
    previewing.value = null;
    await loadEmails();
  } catch (e) {
    toast.error(e.message);
  } finally {
    sending.value = false;
  }
}

const previewUrl = computed(() => {
  if (!previewing.value) return '';
  if (previewing.value.kind === 'announcement') {
    return `/api/admin/events/${eventId.value}/email-preview${qs({ template: 'announcement', subject: ann.value.subject, message: ann.value.message })}`;
  }
  return `/api/admin/events/${eventId.value}/email-preview?template=${previewing.value.template}`;
});

const TEMPLATE_LABELS = {
  invitation: 'Invitation',
  verified: 'Welcome',
  draw_ready: 'Draw ready',
  reminder_verify: 'Reminder: verify',
  reminder_setup: 'Reminder: finish joining',
  reminder_reveal: 'Reminder: reveal',
  announcement: 'Announcement',
  draw_reset: 'Draw reset',
};
const statusTone = { sent: 'text-pine', failed: 'text-berry-700', queued: 'text-moss', sending: 'text-moss' };
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-3xl font-semibold">Reminders &amp; emails</h1>
      <p class="mt-1 text-moss">Nudge people along and keep everyone in the loop. Emails never contain assignment details.</p>
    </header>

    <section class="card card-pad" aria-labelledby="rem-title">
      <h2 id="rem-title" class="flex items-center gap-2 text-xl font-semibold"><BellRing class="h-5 w-5 text-gold-700" aria-hidden="true" /> Reminders</h2>
      <ul class="mt-4 grid gap-3 md:grid-cols-3">
        <li v-for="r in REMINDERS" :key="r.type" class="flex flex-col rounded-2xl border border-cream-200 p-4">
          <h3 class="font-sans text-sm font-semibold text-evergreen">{{ r.title }}</h3>
          <p class="mt-1 text-xs text-moss">{{ r.text }}</p>
          <div class="mt-auto pt-4">
            <template v-if="reminderInfo[r.type]?.available">
              <p class="text-sm">
                <strong class="font-display text-2xl text-evergreen">{{ reminderInfo[r.type].eligible }}</strong> to remind
                <span v-if="reminderInfo[r.type].coolingDown" class="block text-xs text-moss">
                  {{ reminderInfo[r.type].coolingDown }} reminded in the last {{ reminderInfo[r.type].cooldownHours }}h
                </span>
              </p>
              <button
                class="btn-secondary btn-sm mt-3"
                :disabled="!reminderInfo[r.type].eligible"
                @click="previewing = { kind: 'reminder', type: r.type, template: reminderInfo[r.type].template }"
              >
                <Eye class="h-4 w-4" aria-hidden="true" /> Preview &amp; send
              </button>
            </template>
            <p v-else class="text-xs text-moss">{{ reminderInfo[r.type]?.reason ?? 'Loading…' }}</p>
          </div>
        </li>
      </ul>
    </section>

    <section class="card card-pad" aria-labelledby="ann-title">
      <h2 id="ann-title" class="flex items-center gap-2 text-xl font-semibold"><Megaphone class="h-5 w-5 text-gold-700" aria-hidden="true" /> Announcement</h2>
      <form class="mt-4 grid gap-4 md:grid-cols-[1fr_220px]" @submit.prevent="previewing = { kind: 'announcement' }">
        <div class="space-y-4">
          <div>
            <label for="ann-subject" class="label">Subject</label>
            <input id="ann-subject" v-model="ann.subject" class="input" maxlength="120" required minlength="3" placeholder="Gift exchange moved to the 4th floor" />
          </div>
          <div>
            <label for="ann-message" class="label">Message</label>
            <textarea id="ann-message" v-model="ann.message" class="input" rows="5" maxlength="3000" required minlength="3" />
            <p class="hint">{{ 3000 - ann.message.length }} characters left. Plain text; line breaks are kept.</p>
          </div>
        </div>
        <div class="space-y-4">
          <div>
            <label for="ann-audience" class="label">Send to</label>
            <select id="ann-audience" v-model="ann.audience" class="input">
              <option value="all">Everyone</option>
              <option value="verified">Verified participants</option>
              <option value="not_verified">Not yet verified</option>
              <option value="not_revealed">Haven’t revealed</option>
            </select>
            <p v-if="audienceCount !== null" class="hint">{{ audienceCount }} recipient{{ audienceCount === 1 ? '' : 's' }}</p>
          </div>
          <button class="btn-primary w-full" :disabled="!ann.subject.trim() || !ann.message.trim() || !audienceCount"><Eye class="h-4 w-4" aria-hidden="true" /> Preview</button>
        </div>
      </form>
    </section>

    <section class="card card-pad" aria-labelledby="log-title">
      <div class="flex items-center justify-between">
        <h2 id="log-title" class="flex items-center gap-2 text-xl font-semibold"><Inbox class="h-5 w-5 text-gold-700" aria-hidden="true" /> Delivery log</h2>
        <button class="btn-ghost btn-sm" @click="loadEmails"><RefreshCw class="h-4 w-4" aria-hidden="true" /> Refresh</button>
      </div>
      <p class="mt-1 text-xs text-moss">Operational emails only. Message notifications and sign-in codes are private and never listed.</p>
      <EmptyState v-if="!emails.length" title="No emails sent yet" :icon="Inbox" class="mt-4" />
      <div v-else class="table-wrap mt-4">
        <table class="table">
          <thead>
            <tr><th scope="col">Email</th><th scope="col">To</th><th scope="col">Status</th><th scope="col">When</th></tr>
          </thead>
          <tbody>
            <tr v-for="m in emails" :key="m.id">
              <td class="font-semibold text-evergreen">{{ TEMPLATE_LABELS[m.template] ?? m.template }}</td>
              <td>
                <div>{{ m.name ?? m.to }}</div>
                <div v-if="m.name" class="text-xs text-moss">{{ m.to }}</div>
              </td>
              <td :class="['text-sm font-semibold', statusTone[m.status]]">
                {{ m.status }}<span v-if="m.errorCode" class="block text-xs font-normal">{{ m.errorCode.replace(/_/g, ' ') }}</span>
              </td>
              <td class="text-xs text-moss"><time :datetime="m.sentAt ?? m.queuedAt" :title="formatDate(m.sentAt ?? m.queuedAt)">{{ relativeTime(m.sentAt ?? m.queuedAt) }}</time></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <Modal :open="Boolean(previewing)" :title="previewing?.kind === 'announcement' ? 'Preview announcement' : 'Preview reminder'" wide @close="previewing = null">
      <p class="mb-3 text-sm text-moss">
        <template v-if="previewing?.kind === 'reminder'">Will be sent to {{ reminderInfo[previewing.type]?.eligible }} participant(s): {{ reminderInfo[previewing.type]?.audience.map((p) => p.name).join(', ') }}</template>
        <template v-else>Will be sent to {{ audienceCount }} participant(s). Each email is personalised with their name.</template>
      </p>
      <iframe v-if="previewing" :src="previewUrl" title="Email preview" sandbox="" class="h-[55vh] w-full rounded-2xl border border-cream-200 bg-snow" />
      <template #footer>
        <button class="btn-secondary" @click="previewing = null">Cancel</button>
        <button
          class="btn-primary"
          :disabled="sending"
          @click="previewing.kind === 'announcement' ? sendAnnouncement() : sendReminder(previewing.type)"
        >
          <Send class="h-4 w-4" aria-hidden="true" /> {{ sending ? 'Queuing…' : 'Send now' }}
        </button>
      </template>
    </Modal>
  </div>
</template>
