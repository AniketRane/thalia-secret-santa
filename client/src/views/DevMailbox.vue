<script setup>
/** Development-only inbox for MAIL_DRIVER=log. Not available in production. */
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { Inbox, RefreshCw, Trash2 } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import EmptyState from '@/components/EmptyState.vue';
import { get, del } from '@/lib/api.js';
import { formatDate } from '@/lib/ui.js';

const emails = ref([]);
const selected = ref(null);
const unavailable = ref(false);
let timer;

async function load() {
  try {
    emails.value = (await get('/api/dev/mailbox')).emails;
    if (!selected.value && emails.value.length) selected.value = emails.value[0].id;
  } catch {
    unavailable.value = true;
  }
}
async function clearAll() {
  await del('/api/dev/mailbox');
  selected.value = null;
  await load();
}
onMounted(() => {
  load();
  timer = setInterval(load, 4000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div class="bg-paper min-h-dvh">
    <header class="flex flex-wrap items-center justify-between gap-3 border-b border-cream-200 bg-white px-6 py-4">
      <BrandMark compact />
      <div class="flex items-center gap-2">
        <span class="badge bg-gold-100 text-gold-700 ring-gold/30">Development mailbox</span>
        <button class="btn-secondary btn-sm" @click="load"><RefreshCw class="h-4 w-4" aria-hidden="true" /> Refresh</button>
        <button class="btn-danger btn-sm" @click="clearAll"><Trash2 class="h-4 w-4" aria-hidden="true" /> Clear</button>
      </div>
    </header>
    <main id="main" class="grid gap-4 p-4 lg:grid-cols-[360px_1fr]">
      <p v-if="unavailable" class="card card-pad text-sm text-moss lg:col-span-2">
        The dev mailbox is only available when <code>MAIL_DRIVER=log</code> and <code>APP_ENV</code> is not production.
      </p>
      <template v-else>
        <nav class="card overflow-hidden" aria-label="Emails">
          <EmptyState v-if="!emails.length" title="No emails yet" :icon="Inbox" class="m-4">
            Invitations, sign-in codes and reminders will appear here.
          </EmptyState>
          <ul v-else class="max-h-[80vh] divide-y divide-cream-200 overflow-y-auto">
            <li v-for="m in emails" :key="m.id">
              <button
                :class="['w-full px-4 py-3 text-left hover:bg-pine-50', selected === m.id && 'bg-pine-50']"
                :aria-current="selected === m.id ? 'true' : undefined"
                @click="selected = m.id"
              >
                <div class="truncate text-sm font-semibold text-evergreen">{{ m.subject }}</div>
                <div class="truncate text-xs text-moss">{{ m.to }} · {{ formatDate(m.at) }}</div>
              </button>
            </li>
          </ul>
        </nav>
        <section class="card overflow-hidden">
          <iframe
            v-if="selected"
            :key="selected"
            :src="`/api/dev/mailbox/${selected}`"
            title="Email preview"
            sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
            class="h-[80vh] w-full"
          />
        </section>
      </template>
    </main>
  </div>
</template>
