<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { Plus, CalendarRange, Users, ChevronRight, TreePine } from 'lucide-vue-next';
import Modal from '@/components/Modal.vue';
import EmptyState from '@/components/EmptyState.vue';
import Spinner from '@/components/Spinner.vue';
import { adminState, loadEvents, EVENT_STATUS } from '@/lib/admin.js';
import { post } from '@/lib/api.js';
import { formatDate, toast } from '@/lib/ui.js';

const router = useRouter();
const loading = ref(true);
const creating = ref(false);
const showCreate = ref(false);
const title = ref(`Thalia Secret Santa ${new Date().getFullYear()}`);

onMounted(async () => {
  await loadEvents().catch((e) => toast.error(e.message));
  loading.value = false;
});

async function create() {
  creating.value = true;
  try {
    const { event } = await post('/api/admin/events', { title: title.value });
    await loadEvents();
    showCreate.value = false;
    toast('Event created. Next: add participants.');
    router.push({ name: 'admin-settings', params: { id: event.id } });
  } catch (e) {
    toast.error(e.message);
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl font-semibold">Secret Santa events</h1>
        <p class="mt-1 text-moss">Create an event, invite colleagues, then run the draw.</p>
      </div>
      <button class="btn-primary" @click="showCreate = true"><Plus class="h-4 w-4" aria-hidden="true" /> New event</button>
    </div>

    <Spinner v-if="loading" block />
    <EmptyState v-else-if="!adminState.events.length" title="No events yet" :icon="TreePine">
      Start your first Thalia Secret Santa. You can add participants by hand or import a CSV.
      <template #actions><button class="btn-primary" @click="showCreate = true">Create an event</button></template>
    </EmptyState>
    <ul v-else class="grid gap-4 md:grid-cols-2">
      <li v-for="e in adminState.events" :key="e.id">
        <RouterLink :to="{ name: 'admin-dashboard', params: { id: e.id } }" class="card card-pad group flex items-center gap-4 hover:shadow-lift">
          <span class="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-pine-50 text-pine"><CalendarRange class="h-6 w-6" aria-hidden="true" /></span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="truncate font-display text-lg font-semibold text-evergreen">{{ e.title }}</span>
              <span :class="['badge', EVENT_STATUS[e.status].tone]">{{ EVENT_STATUS[e.status].label }}</span>
            </div>
            <p class="mt-1 flex flex-wrap gap-x-4 text-sm text-moss">
              <span class="inline-flex items-center gap-1"><Users class="h-4 w-4" aria-hidden="true" /> {{ e.participantCount }} participants</span>
              <span v-if="e.exchangeAt">Exchange {{ formatDate(e.exchangeAt, { time: false }) }}</span>
            </p>
          </div>
          <ChevronRight class="h-5 w-5 text-moss transition group-hover:translate-x-0.5" aria-hidden="true" />
        </RouterLink>
      </li>
    </ul>

    <Modal :open="showCreate" title="New Secret Santa event" @close="showCreate = false">
      <form id="create-event" @submit.prevent="create">
        <label for="new-title" class="label">Event title</label>
        <input id="new-title" v-model="title" class="input" maxlength="120" required />
        <p class="hint">You can configure dates, budget and guidelines next. Organisation: Thalia Technologies Pvt. Ltd.</p>
      </form>
      <template #footer>
        <button class="btn-secondary" @click="showCreate = false">Cancel</button>
        <button class="btn-primary" form="create-event" :disabled="creating || !title.trim()">{{ creating ? 'Creating…' : 'Create event' }}</button>
      </template>
    </Modal>
  </div>
</template>
