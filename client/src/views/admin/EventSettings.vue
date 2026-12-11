<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Save, Trash2 } from 'lucide-vue-next';
import Spinner from '@/components/Spinner.vue';
import Modal from '@/components/Modal.vue';
import { get, patch, del } from '@/lib/api.js';
import { loadEvents } from '@/lib/admin.js';
import { toLocalInput, fromLocalInput, toast } from '@/lib/ui.js';

const route = useRoute();
const router = useRouter();
const event = ref(null);
const form = ref(null);
const saving = ref(false);
const deleteOpen = ref(false);
const readOnly = computed(() => event.value?.status === 'completed');

async function load() {
  const { event: e } = await get(`/api/admin/events/${route.params.id}`);
  event.value = e;
  form.value = {
    title: e.title,
    organisationName: e.organisationName,
    description: e.description ?? '',
    drawOpensAt: toLocalInput(e.drawOpensAt),
    drawClosesAt: toLocalInput(e.drawClosesAt),
    exchangeAt: toLocalInput(e.exchangeAt),
    budgetMin: e.budgetMin ?? '',
    budgetMax: e.budgetMax ?? '',
    currency: e.currency,
    guidelines: e.guidelines ?? '',
    location: e.location ?? '',
    messagingEnabled: e.messagingEnabled,
    wishlistEnabled: e.wishlistEnabled,
  };
}
watch(() => route.params.id, () => load().catch((e) => toast.error(e.message)), { immediate: true });

const num = (v) => (v === '' || v === null ? null : Number(v));

async function save() {
  saving.value = true;
  try {
    const f = form.value;
    await patch(`/api/admin/events/${event.value.id}`, {
      title: f.title,
      organisationName: f.organisationName,
      description: f.description || null,
      drawOpensAt: fromLocalInput(f.drawOpensAt),
      drawClosesAt: fromLocalInput(f.drawClosesAt),
      exchangeAt: fromLocalInput(f.exchangeAt),
      budgetMin: num(f.budgetMin),
      budgetMax: num(f.budgetMax),
      currency: f.currency,
      guidelines: f.guidelines || null,
      location: f.location || null,
      messagingEnabled: f.messagingEnabled,
      wishlistEnabled: f.wishlistEnabled,
    });
    await Promise.all([load(), loadEvents()]);
    toast('Settings saved.');
  } catch (e) {
    toast.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function remove() {
  try {
    await del(`/api/admin/events/${event.value.id}`);
    await loadEvents();
    toast('Draft event deleted.');
    router.push({ name: 'admin-events' });
  } catch (e) {
    toast.error(e.message);
  }
}
</script>

<template>
  <Spinner v-if="!form" block />
  <form v-else class="space-y-6" @submit.prevent="save">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-3xl font-semibold">Event settings</h1>
        <p class="mt-1 text-moss">What participants see on their page and in emails.</p>
      </div>
      <button class="btn-primary" :disabled="saving || readOnly"><Save class="h-4 w-4" aria-hidden="true" /> {{ saving ? 'Saving…' : 'Save changes' }}</button>
    </div>
    <fieldset :disabled="readOnly" class="grid gap-6 lg:grid-cols-2">
      <section class="card card-pad space-y-4">
        <h2 class="text-xl font-semibold">Basics</h2>
        <div>
          <label for="s-title" class="label">Event title</label>
          <input id="s-title" v-model="form.title" class="input" maxlength="120" required />
        </div>
        <div>
          <label for="s-org" class="label">Organisation</label>
          <input id="s-org" v-model="form.organisationName" class="input" maxlength="120" required />
        </div>
        <div>
          <label for="s-desc" class="label">Welcome note</label>
          <textarea id="s-desc" v-model="form.description" class="input" rows="4" maxlength="2000" placeholder="A warm hello to everyone joining…" />
        </div>
        <div>
          <label for="s-loc" class="label">Venue (optional)</label>
          <input id="s-loc" v-model="form.location" class="input" maxlength="200" placeholder="e.g. Pantry, 4th floor" />
        </div>
      </section>

      <section class="card card-pad space-y-4">
        <h2 class="text-xl font-semibold">Dates</h2>
        <div>
          <label for="s-open" class="label">Draw opens</label>
          <input id="s-open" v-model="form.drawOpensAt" type="datetime-local" class="input" aria-describedby="s-open-hint" />
          <p id="s-open-hint" class="hint">Earliest time the draw can run and recipients can be revealed. Leave empty for “any time”.</p>
        </div>
        <div>
          <label for="s-close" class="label">Reveal by</label>
          <input id="s-close" v-model="form.drawClosesAt" type="datetime-local" class="input" aria-describedby="s-close-hint" />
          <p id="s-close-hint" class="hint">Shown to participants and in reminders as the deadline to reveal.</p>
        </div>
        <div>
          <label for="s-ex" class="label">Gift exchange</label>
          <input id="s-ex" v-model="form.exchangeAt" type="datetime-local" class="input" />
        </div>
      </section>

      <section class="card card-pad space-y-4">
        <h2 class="text-xl font-semibold">Gifts</h2>
        <div class="grid grid-cols-[1fr_1fr_100px] gap-3">
          <div>
            <label for="s-min" class="label">Budget from</label>
            <input id="s-min" v-model="form.budgetMin" type="number" min="0" class="input" inputmode="numeric" />
          </div>
          <div>
            <label for="s-max" class="label">Budget up to</label>
            <input id="s-max" v-model="form.budgetMax" type="number" min="0" class="input" inputmode="numeric" />
          </div>
          <div>
            <label for="s-cur" class="label">Currency</label>
            <select id="s-cur" v-model="form.currency" class="input">
              <option>INR</option><option>USD</option><option>EUR</option><option>GBP</option><option>AED</option><option>SGD</option>
            </select>
          </div>
        </div>
        <div>
          <label for="s-guide" class="label">Gift guidelines</label>
          <textarea id="s-guide" v-model="form.guidelines" class="input" rows="4" maxlength="3000" placeholder="Keep it office-friendly. Wrap your gift…" />
        </div>
      </section>

      <section class="card card-pad space-y-4">
        <h2 class="text-xl font-semibold">Features</h2>
        <label class="flex items-start justify-between gap-4">
          <span class="text-sm">
            <span class="font-semibold text-evergreen">Anonymous messaging</span>
            <span class="block text-xs text-moss">Participants can chat with their recipient and their Secret Santa. Organisers can’t read messages.</span>
          </span>
          <input v-model="form.messagingEnabled" type="checkbox" role="switch" class="mt-1 h-5 w-5 accent-evergreen" />
        </label>
        <label class="flex items-start justify-between gap-4">
          <span class="text-sm">
            <span class="font-semibold text-evergreen">Wishlists</span>
            <span class="block text-xs text-moss">Participants can leave gift hints, readable only by their own Secret Santa.</span>
          </span>
          <input v-model="form.wishlistEnabled" type="checkbox" role="switch" class="mt-1 h-5 w-5 accent-evergreen" />
        </label>
      </section>
    </fieldset>

    <section v-if="event.status === 'draft'" class="card card-pad flex flex-wrap items-center justify-between gap-3">
      <p class="text-sm text-moss">Delete this draft event and its participant list. Only possible before the event is opened.</p>
      <button type="button" class="btn-danger" @click="deleteOpen = true"><Trash2 class="h-4 w-4" aria-hidden="true" /> Delete draft</button>
    </section>

    <Modal :open="deleteOpen" title="Delete this draft event?" @close="deleteOpen = false">
      <p class="text-sm">“{{ event.title }}” and its participant list will be deleted permanently.</p>
      <template #footer>
        <button type="button" class="btn-secondary" @click="deleteOpen = false">Cancel</button>
        <button type="button" class="btn-danger" @click="remove">Delete</button>
      </template>
    </Modal>
  </form>
</template>
