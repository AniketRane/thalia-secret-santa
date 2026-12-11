<script setup>
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { UserPlus, Upload, Download, Search, Pencil, UserMinus, Undo2, Send, Users, FileDown, AlertTriangle, CheckCircle2 } from 'lucide-vue-next';
import Modal from '@/components/Modal.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import EmptyState from '@/components/EmptyState.vue';
import Spinner from '@/components/Spinner.vue';
import { get, post, patch, qs } from '@/lib/api.js';
import { formatDate, relativeTime, toast } from '@/lib/ui.js';

const route = useRoute();
const eventId = computed(() => route.params.id);
const event = ref(null);
const list = ref([]);
const total = ref(0);
const loading = ref(true);
const filters = ref({ q: '', verification: 'all', draw: 'all', status: 'all' });
const locked = computed(() => event.value && !['draft', 'open'].includes(event.value.status));

let searchTimer;
async function load() {
  loading.value = true;
  try {
    const [ev, res] = await Promise.all([
      get(`/api/admin/events/${eventId.value}`),
      get(`/api/admin/events/${eventId.value}/participants${qs(filters.value)}`),
    ]);
    event.value = ev.event;
    list.value = res.participants;
    total.value = res.total;
  } catch (e) {
    toast.error(e.message);
  } finally {
    loading.value = false;
  }
}
watch(eventId, load, { immediate: true });
watch(
  () => ({ ...filters.value }),
  () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(load, 250);
  },
);

/* add / edit */
const editing = ref(null); // null | {id?, name, email}
const saving = ref(false);
function openAdd() {
  editing.value = { name: '', email: '' };
}
function openEdit(p) {
  editing.value = { id: p.id, name: p.name, email: p.email, originalEmail: p.email };
}
async function saveParticipant() {
  saving.value = true;
  try {
    const body = { name: editing.value.name, email: editing.value.email };
    if (editing.value.id) await patch(`/api/admin/events/${eventId.value}/participants/${editing.value.id}`, body);
    else await post(`/api/admin/events/${eventId.value}/participants`, body);
    toast(editing.value.id ? 'Participant updated.' : event.value.status === 'open' ? 'Participant added and invited.' : 'Participant added.');
    editing.value = null;
    await load();
  } catch (e) {
    toast.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function act(p, action, message) {
  try {
    await post(`/api/admin/events/${eventId.value}/participants/${p.id}/${action}`);
    toast(message);
    await load();
  } catch (e) {
    toast.error(e.message);
  }
}
const confirmRemove = ref(null);

/* CSV import */
const importOpen = ref(false);
const csvText = ref('');
const validation = ref(null);
const importing = ref(false);
function openImport() {
  csvText.value = '';
  validation.value = null;
  importOpen.value = true;
}
async function onFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 500_000) return toast.error('That file is too large (max 500 KB).');
  csvText.value = await file.text();
  await validate();
}
async function validate() {
  if (!csvText.value.trim()) return;
  try {
    validation.value = await post(`/api/admin/events/${eventId.value}/participants/import/validate`, { csv: csvText.value });
  } catch (e) {
    toast.error(e.message);
  }
}
async function doImport() {
  importing.value = true;
  try {
    const res = await post(`/api/admin/events/${eventId.value}/participants/import`, { csv: csvText.value });
    toast(`Imported ${res.imported} participant${res.imported === 1 ? '' : 's'}${res.skipped ? ` (${res.skipped} skipped)` : ''}.`);
    importOpen.value = false;
    await load();
  } catch (e) {
    toast.error(e.message);
  } finally {
    importing.value = false;
  }
}

const deliveryLabel = { queued: 'Sending…', sending: 'Sending…', sent: 'Delivered to provider', failed: 'Delivery failed' };
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-3xl font-semibold">Participants</h1>
        <p class="mt-1 text-moss">{{ total }} in this event. Statuses only — assignments are never visible here.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a :href="`/api/admin/events/${eventId}/participants/export.csv`" class="btn-secondary" download><Download class="h-4 w-4" aria-hidden="true" /> Export</a>
        <button class="btn-secondary" :disabled="locked" @click="openImport"><Upload class="h-4 w-4" aria-hidden="true" /> Import CSV</button>
        <button class="btn-primary" :disabled="locked" @click="openAdd"><UserPlus class="h-4 w-4" aria-hidden="true" /> Add participant</button>
      </div>
    </div>

    <p v-if="locked" class="flex gap-2 rounded-2xl bg-gold-100 p-3 text-sm text-gold-700">
      <AlertTriangle class="h-4 w-4 shrink-0" aria-hidden="true" /> The draw has been made, so participants can no longer be added, edited or removed (that would
      silently break assignments).
    </p>

    <!-- Filters -->
    <div class="card flex flex-wrap items-end gap-3 p-4">
      <div class="min-w-56 flex-1">
        <label for="search" class="label">Search</label>
        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-moss" aria-hidden="true" />
          <input id="search" v-model="filters.q" class="input pl-9" placeholder="Name or email" type="search" />
        </div>
      </div>
      <div>
        <label for="f-ver" class="label">Verification</label>
        <select id="f-ver" v-model="filters.verification" class="input">
          <option value="all">All</option>
          <option value="verified">Verified</option>
          <option value="unverified">Not verified</option>
        </select>
      </div>
      <div>
        <label for="f-draw" class="label">Draw</label>
        <select id="f-draw" v-model="filters.draw" class="input">
          <option value="all">All</option>
          <option value="drawn">Has drawn</option>
          <option value="not_drawn">Not drawn</option>
        </select>
      </div>
      <div>
        <label for="f-status" class="label">Status</label>
        <select id="f-status" v-model="filters.status" class="input">
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="removed">Removed</option>
        </select>
      </div>
    </div>

    <Spinner v-if="loading && !list.length" block />
    <EmptyState v-else-if="!total" title="No participants yet" :icon="Users">
      Add colleagues one by one or import a CSV with their name and work email.
      <template #actions>
        <button class="btn-primary" :disabled="locked" @click="openAdd">Add participant</button>
        <button class="btn-secondary" :disabled="locked" @click="openImport">Import CSV</button>
      </template>
    </EmptyState>
    <EmptyState v-else-if="!list.length" title="No matches" :icon="Search">Try a different search or filter.</EmptyState>
    <div v-else class="table-wrap bg-white">
      <table class="table">
        <caption class="sr-only">Participants and their status</caption>
        <thead>
          <tr>
            <th scope="col">Participant</th>
            <th scope="col">Status</th>
            <th scope="col">Invitation</th>
            <th scope="col"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in list" :key="p.id" :class="p.status === 'removed' && 'opacity-60'">
            <td>
              <div class="font-semibold text-evergreen">{{ p.name }}</div>
              <div class="text-xs text-moss">{{ p.email }}</div>
            </td>
            <td><StatusBadge :stage="p.stage" /></td>
            <td class="text-xs">
              <template v-if="p.invitation">
                <span :class="p.invitation.status === 'failed' ? 'font-semibold text-berry-700' : 'text-moss'">
                  {{ deliveryLabel[p.invitation.status] }}
                </span>
                <span v-if="p.invitation.errorCode" class="block text-berry-700">{{ p.invitation.errorCode.replace(/_/g, ' ') }}</span>
                <span class="block text-moss">{{ relativeTime(p.invitedAt) }}<template v-if="p.inviteCount > 1"> · sent {{ p.inviteCount }}×</template></span>
              </template>
              <span v-else class="text-moss">{{ event?.status === 'draft' ? 'Sent when the event opens' : 'Not sent' }}</span>
            </td>
            <td>
              <div class="flex justify-end gap-1">
                <template v-if="!locked">
                  <button
                    v-if="p.status === 'active' && !p.verified && event?.status === 'open'"
                    class="btn-ghost btn-sm"
                    :aria-label="`Resend invitation to ${p.name}`"
                    @click="act(p, 'resend-invite', `Invitation resent to ${p.name}.`)"
                  >
                    <Send class="h-4 w-4" aria-hidden="true" /> Resend
                  </button>
                  <button class="btn-ghost btn-sm" :aria-label="`Edit ${p.name}`" @click="openEdit(p)"><Pencil class="h-4 w-4" aria-hidden="true" /></button>
                  <button v-if="p.status === 'active'" class="btn-ghost btn-sm text-berry-700" :aria-label="`Remove ${p.name}`" @click="confirmRemove = p">
                    <UserMinus class="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button v-else class="btn-ghost btn-sm" :aria-label="`Restore ${p.name}`" @click="act(p, 'restore', `${p.name} restored.`)">
                    <Undo2 class="h-4 w-4" aria-hidden="true" /> Restore
                  </button>
                </template>
                <span v-else-if="p.verifiedAt" class="text-xs text-moss">Verified {{ formatDate(p.verifiedAt, { time: false }) }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Add / edit -->
    <Modal :open="Boolean(editing)" :title="editing?.id ? 'Edit participant' : 'Add participant'" @close="editing = null">
      <form v-if="editing" id="participant-form" class="space-y-4" @submit.prevent="saveParticipant">
        <div>
          <label for="p-name" class="label">Full name</label>
          <input id="p-name" v-model="editing.name" class="input" maxlength="120" required autocomplete="off" />
        </div>
        <div>
          <label for="p-email" class="label">Work email</label>
          <input id="p-email" v-model="editing.email" type="email" class="input" maxlength="254" required autocomplete="off" />
          <p v-if="editing.id && editing.email.trim().toLowerCase() !== editing.originalEmail" class="hint !text-gold-700">
            Changing the email resets their verification. A new invitation will be sent.
          </p>
          <p v-else-if="!editing.id && event?.status === 'open'" class="hint">They’ll receive an invitation right away.</p>
        </div>
      </form>
      <template #footer>
        <button class="btn-secondary" @click="editing = null">Cancel</button>
        <button class="btn-primary" form="participant-form" :disabled="saving">{{ saving ? 'Saving…' : 'Save' }}</button>
      </template>
    </Modal>

    <!-- Remove confirm -->
    <Modal :open="Boolean(confirmRemove)" title="Remove participant?" @close="confirmRemove = null">
      <p class="text-sm">
        <strong>{{ confirmRemove?.name }}</strong> won’t be able to sign in and won’t be included in the draw. You can restore them before the draw.
      </p>
      <template #footer>
        <button class="btn-secondary" @click="confirmRemove = null">Cancel</button>
        <button class="btn-danger" @click="act(confirmRemove, 'remove', `${confirmRemove.name} removed.`), (confirmRemove = null)">Remove</button>
      </template>
    </Modal>

    <!-- Import -->
    <Modal :open="importOpen" title="Import participants from CSV" wide @close="importOpen = false">
      <div class="space-y-4">
        <p class="text-sm text-moss">
          Columns: <code class="rounded bg-cream px-1">name</code>, <code class="rounded bg-cream px-1">email</code> (header row optional).
          <a href="/api/admin/participants/template.csv" class="link inline-flex items-center gap-1" download><FileDown class="h-4 w-4" aria-hidden="true" /> Download template</a>
        </p>
        <div>
          <label for="csv-file" class="label">Choose a CSV file</label>
          <input id="csv-file" type="file" accept=".csv,text/csv" class="block text-sm file:mr-3 file:rounded-full file:border-0 file:bg-pine-50 file:px-4 file:py-2 file:font-semibold file:text-pine" @change="onFile" />
        </div>
        <div>
          <label for="csv-text" class="label">…or paste CSV</label>
          <textarea id="csv-text" v-model="csvText" rows="5" class="input font-mono text-xs" placeholder="name,email&#10;Alex Example,alex@example.com" />
          <button class="btn-secondary btn-sm mt-2" :disabled="!csvText.trim()" @click="validate">Check rows</button>
        </div>

        <div v-if="validation" class="space-y-3">
          <p class="flex flex-wrap gap-3 text-sm font-semibold">
            <span class="inline-flex items-center gap-1 text-pine"><CheckCircle2 class="h-4 w-4" aria-hidden="true" /> {{ validation.validCount }} ready to import</span>
            <span v-if="validation.errorCount" class="inline-flex items-center gap-1 text-berry-700"><AlertTriangle class="h-4 w-4" aria-hidden="true" /> {{ validation.errorCount }} with problems (will be skipped)</span>
          </p>
          <div class="table-wrap max-h-72 overflow-y-auto">
            <table class="table !min-w-0">
              <thead>
                <tr><th scope="col">Line</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Result</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in validation.rows" :key="r.line" :class="!r.valid && 'bg-berry-50/60'">
                  <td class="tabular-nums">{{ r.line }}</td>
                  <td>{{ r.name }}</td>
                  <td>{{ r.email }}</td>
                  <td :class="r.valid ? 'text-pine' : 'text-berry-700'">{{ r.valid ? 'OK' : r.errors.join('; ') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <template #footer>
        <button class="btn-secondary" @click="importOpen = false">Cancel</button>
        <button class="btn-primary" :disabled="importing || !validation?.validCount" @click="doImport">
          {{ importing ? 'Importing…' : `Import ${validation?.validCount ?? 0} participants` }}
        </button>
      </template>
    </Modal>
  </div>
</template>
