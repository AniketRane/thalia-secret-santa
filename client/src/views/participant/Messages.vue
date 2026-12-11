<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Gift, Sparkles } from 'lucide-vue-next';
import ChatThread from '@/components/ChatThread.vue';
import Spinner from '@/components/Spinner.vue';
import { vault, loadMe, decryptAssignment, refreshUnread } from '@/lib/vault.js';
import { loadConfig } from '@/lib/api.js';

const route = useRoute();
const router = useRouter();
const me = computed(() => vault.me);
const ready = ref(false);
const error = ref('');
const tab = ref(route.query.tab === 'giving' ? 'giving' : 'receiving');
const recipientName = ref('');
const unread = computed(() => vault.unread);
const maxChars = ref(1000);

onMounted(async () => {
  await loadMe().catch(() => {});
  maxChars.value = (await loadConfig().catch(() => ({}))).maxMessageChars ?? 1000;
  if (!me.value.assignmentAvailable || !me.value.event.messagingEnabled) {
    error.value = 'Messaging becomes available after the draw for everyone included in it.';
    return;
  }
  try {
    const a = await decryptAssignment();
    recipientName.value = a.recipient.name;
    await refreshUnread();
    // Open the conversation that has new messages, unless a tab was asked for explicitly.
    if (!route.query.tab && !unread.value.receiving && unread.value.giving) tab.value = 'giving';
    ready.value = true;
  } catch (e) {
    error.value = e.message;
  }
});

const tabs = computed(() => [
  { id: 'receiving', label: 'My Secret Santa', sub: 'The person buying for you', icon: Sparkles },
  { id: 'giving', label: 'My recipient', sub: recipientName.value ? `${recipientName.value} — you’re buying for them` : 'The person you’re buying for', icon: Gift },
]);
const readOnly = computed(() => me.value.event.status !== 'drawn');

function select(id) {
  tab.value = id;
  router.replace({ query: { tab: id } });
}
function onTabKey(e) {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const next = tab.value === 'giving' ? 'receiving' : 'giving';
    select(next);
    document.getElementById(`tab-${next}`)?.focus();
  }
}
</script>

<template>
  <div class="space-y-5">
    <header>
      <h1 class="text-3xl font-semibold">Anonymous messages</h1>
      <p class="mt-1 text-moss">Chat with your recipient as their anonymous Secret Santa, or reply to your own Secret Santa. Nobody ever sees who is behind “Your Secret Santa”.</p>
    </header>

    <p v-if="error" class="card card-pad text-moss">{{ error }}</p>
    <Spinner v-else-if="!ready" block label="Opening your conversations…" />

    <template v-else>
      <div role="tablist" aria-label="Conversations" class="grid grid-cols-2 gap-2 rounded-3xl bg-cream p-1.5" @keydown="onTabKey">
        <button
          v-for="t in tabs"
          :id="`tab-${t.id}`"
          :key="t.id"
          role="tab"
          :aria-selected="tab === t.id"
          :aria-controls="`panel-${t.id}`"
          :tabindex="tab === t.id ? 0 : -1"
          :class="['flex items-center gap-3 rounded-[1.25rem] px-3 py-3 text-left transition sm:px-4', tab === t.id ? 'bg-white shadow-soft' : 'hover:bg-white/50']"
          @click="select(t.id)"
        >
          <component :is="t.icon" :class="['h-5 w-5 shrink-0', t.id === 'giving' ? 'text-berry' : 'text-gold-700']" aria-hidden="true" />
          <span class="min-w-0">
            <span class="flex items-center gap-2 text-sm font-semibold text-evergreen">
              {{ t.label }}
              <span v-if="unread[t.id]" class="rounded-full bg-berry px-1.5 text-[11px] text-white">{{ unread[t.id] }}<span class="sr-only"> unread</span></span>
            </span>
            <span class="hidden truncate text-xs text-moss sm:block">{{ t.sub }}</span>
          </span>
        </button>
      </div>

      <section :id="`panel-${tab}`" role="tabpanel" :aria-labelledby="`tab-${tab}`" class="card card-pad">
        <div class="mb-1 rounded-2xl bg-pine-50 px-4 py-3 text-sm text-pine">
          <template v-if="tab === 'giving'">
            You’re chatting with <strong>{{ recipientName }}</strong>. They see you only as <strong>“Your Secret Santa”</strong>.
          </template>
          <template v-else>
            You’re chatting with <strong>your Secret Santa</strong>. Their identity is hidden; they know who you are (that’s how they pick your gift!).
          </template>
        </div>
        <ChatThread
          :key="tab"
          :role="tab"
          :other-label="tab === 'giving' ? recipientName : 'Your Secret Santa'"
          :max-chars="maxChars"
          :read-only="readOnly"
          @unread="(n) => (vault.unread[tab] = n)"
        >
          <template #empty>
            <template v-if="tab === 'giving'">Ask {{ recipientName.split(' ')[0] }} about their favourite things — they’ll never know it’s you.</template>
            <template v-else>When your Secret Santa writes to you, it’ll show up here. You can also send them a hint first!</template>
          </template>
        </ChatThread>
      </section>
    </template>
  </div>
</template>
