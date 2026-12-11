<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { Bell, CalendarRange, LogOut } from 'lucide-vue-next';
import { vault, resetVault } from '@/lib/vault.js';
import { get, post, put } from '@/lib/api.js';
import { toast } from '@/lib/ui.js';

const router = useRouter();
const me = computed(() => vault.me);
const notifications = ref(me.value.participant.messageNotifications);
const events = ref([]);

onMounted(async () => {
  events.value = (await get('/api/me/events').catch(() => ({ events: [] }))).events;
});

async function saveNotifications() {
  try {
    await put('/api/me/preferences', { messageNotifications: notifications.value });
    toast(notifications.value ? 'We’ll email you when a message arrives.' : 'Message emails turned off.');
  } catch (e) {
    notifications.value = !notifications.value;
    toast.error(e.message);
  }
}

async function switchEvent(participantId) {
  await post('/api/me/select-event', { participantId });
  resetVault();
  router.push('/app').then(() => window.location.reload());
}

async function signOut() {
  await post('/api/auth/logout').catch(() => {});
  resetVault();
  router.push('/');
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5">
    <h1 class="text-3xl font-semibold">Settings</h1>

    <section class="card card-pad">
      <h2 class="flex items-center gap-2 text-lg font-semibold"><Bell class="h-5 w-5 text-gold-700" aria-hidden="true" /> Email notifications</h2>
      <label class="mt-4 flex items-start justify-between gap-4">
        <span class="text-sm">
          Email me when I have a new anonymous message
          <span class="block text-xs text-moss">Emails never include the message itself or who sent it.</span>
        </span>
        <input v-model="notifications" type="checkbox" role="switch" class="mt-1 h-5 w-5 accent-evergreen" @change="saveNotifications" />
      </label>
    </section>

    <section v-if="events.length > 1" class="card card-pad">
      <h2 class="flex items-center gap-2 text-lg font-semibold"><CalendarRange class="h-5 w-5 text-gold-700" aria-hidden="true" /> Your events</h2>
      <ul class="mt-3 divide-y divide-cream-200">
        <li v-for="e in events" :key="e.participantId" class="flex items-center justify-between gap-3 py-3">
          <span class="text-sm font-semibold">{{ e.title }}</span>
          <span v-if="e.participantId === me.participant.id" class="badge bg-pine-50 text-pine ring-pine-100">Current</span>
          <button v-else class="btn-secondary btn-sm" @click="switchEvent(e.participantId)">Switch</button>
        </li>
      </ul>
    </section>

    <section class="card card-pad flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm text-moss">Signed in as <strong class="text-charcoal">{{ me.participant.email }}</strong></p>
      <button class="btn-secondary" @click="signOut"><LogOut class="h-4 w-4" aria-hidden="true" /> Sign out</button>
    </section>
  </div>
</template>
