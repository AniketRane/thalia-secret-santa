<script setup>
/**
 * One anonymous conversation. Message text is rendered with text interpolation only (never
 * v-html), so even a malicious sender cannot inject markup or scripts.
 */
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { Send, Flag, ShieldAlert } from 'lucide-vue-next';
import Modal from './Modal.vue';
import Spinner from './Spinner.vue';
import { fetchThread, sendMessage, markRead, reportMessage } from '@/lib/vault.js';
import { toast, formatDate } from '@/lib/ui.js';

const props = defineProps({
  role: { type: String, required: true }, // giving | receiving
  otherLabel: { type: String, required: true },
  maxChars: { type: Number, default: 1000 },
  readOnly: { type: Boolean, default: false },
});
const emit = defineEmits(['unread']);

const messages = ref([]);
const loading = ref(true);
const loadError = ref('');
const text = ref('');
const sending = ref(false);
const list = ref(null);
const reportTarget = ref(null);
const reportReason = ref('inappropriate');
let timer;

const remaining = computed(() => props.maxChars - text.value.length);
const canSend = computed(() => text.value.trim().length > 0 && remaining.value >= 0 && !sending.value);

async function load({ scroll = false } = {}) {
  try {
    const t = await fetchThread(props.role);
    const before = messages.value.length;
    messages.value = t.messages;
    loadError.value = '';
    const unread = t.messages.filter((m) => !m.mine && !m.readAt);
    if (unread.length) {
      await markRead(props.role, Math.max(...unread.map((m) => m.id))).catch(() => {});
    }
    emit('unread', 0);
    if (scroll || t.messages.length > before) {
      await nextTick();
      list.value?.scrollTo({ top: list.value.scrollHeight });
    }
  } catch (e) {
    loadError.value = e.message;
  } finally {
    loading.value = false;
  }
}

async function send() {
  if (!canSend.value) return;
  sending.value = true;
  try {
    await sendMessage(props.role, text.value.trim());
    text.value = '';
    await load({ scroll: true });
  } catch (e) {
    toast.error(e.message);
  } finally {
    sending.value = false;
  }
}

function onKeydown(e) {
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send();
}

async function submitReport() {
  try {
    await reportMessage(props.role, reportTarget.value.id, reportReason.value);
    toast('Thanks — the report was sent to the organisers (they can’t read the message itself).');
  } catch (e) {
    toast.error(e.message);
  } finally {
    reportTarget.value = null;
  }
}

onMounted(() => {
  load({ scroll: true });
  timer = setInterval(() => !document.hidden && load(), 20_000);
});
onBeforeUnmount(() => clearInterval(timer));
watch(() => props.role, () => load({ scroll: true }));
</script>

<template>
  <div class="flex h-[min(70vh,640px)] flex-col">
    <div ref="list" class="flex-1 space-y-3 overflow-y-auto px-1 py-4" aria-live="polite" aria-relevant="additions">
      <Spinner v-if="loading" block label="Loading messages…" />
      <p v-else-if="loadError" class="rounded-2xl bg-berry-50 p-4 text-sm text-berry-700" role="alert">{{ loadError }}</p>
      <div v-else-if="!messages.length" class="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-moss">
        <p class="font-display text-lg text-evergreen">No messages yet</p>
        <p class="max-w-xs"><slot name="empty" /></p>
      </div>
      <template v-else>
        <div v-for="m in messages" :key="m.id" :class="['flex', m.mine ? 'justify-end' : 'justify-start']">
          <div
            :class="[
              'group max-w-[85%] rounded-3xl px-4 py-2.5 shadow-soft sm:max-w-[70%]',
              m.mine ? 'rounded-br-md bg-evergreen text-white' : 'rounded-bl-md border border-cream-200 bg-white',
            ]"
          >
            <p :class="['text-[11px] font-semibold', m.mine ? 'text-gold' : 'text-berry-700']">{{ m.mine ? 'You' : otherLabel }}</p>
            <p v-if="m.broken" class="text-sm italic opacity-80">This message could not be decrypted.</p>
            <p v-else class="text-[15px] break-words whitespace-pre-wrap">{{ m.text }}</p>
            <div :class="['mt-1 flex items-center gap-2 text-[11px]', m.mine ? 'text-white/60' : 'text-moss']">
              <time :datetime="m.sentAt">{{ formatDate(m.sentAt) }}</time>
              <span v-if="m.mine && m.readAt">· Read</span>
              <button
                v-if="!m.mine"
                class="ml-auto inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 opacity-70 hover:bg-cream hover:opacity-100 focus:opacity-100"
                :aria-label="`Report message from ${formatDate(m.sentAt)}`"
                @click="reportTarget = m"
              >
                <Flag class="h-3 w-3" aria-hidden="true" /> Report
              </button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <form v-if="!readOnly" class="border-t border-cream-200 pt-3" @submit.prevent="send">
      <label :for="`composer-${role}`" class="sr-only">Write a message to {{ otherLabel }}</label>
      <div class="flex items-end gap-2">
        <textarea
          :id="`composer-${role}`"
          v-model="text"
          rows="2"
          class="input min-h-12 resize-none"
          :maxlength="maxChars"
          placeholder="Write an anonymous message…"
          @keydown="onKeydown"
        />
        <button class="btn-primary h-12 w-12 shrink-0 !px-0" :disabled="!canSend" aria-label="Send message">
          <Send class="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <p class="mt-1.5 flex justify-between text-xs text-moss">
        <span>Ctrl/⌘ + Enter to send · Messages are encrypted; organisers can’t read them</span>
        <span :class="remaining < 50 && 'font-semibold text-berry-700'" aria-live="polite">{{ remaining }} left</span>
      </p>
    </form>
    <p v-else class="border-t border-cream-200 pt-3 text-center text-sm text-moss">This conversation is closed. You can still read it.</p>

    <Modal :open="Boolean(reportTarget)" title="Report this message" @close="reportTarget = null">
      <p class="flex gap-2 text-sm text-moss">
        <ShieldAlert class="mt-0.5 h-4 w-4 shrink-0 text-berry" aria-hidden="true" />
        The organisers will see that a message was reported and why — but not its content or who sent it. If you feel unsafe, please also contact
        HR directly.
      </p>
      <fieldset class="mt-4 space-y-2">
        <legend class="label">Reason</legend>
        <label v-for="[v, l] in [['inappropriate', 'Inappropriate'], ['harassment', 'Harassment'], ['spam', 'Spam'], ['other', 'Something else']]" :key="v" class="flex items-center gap-2 text-sm">
          <input v-model="reportReason" type="radio" name="reason" :value="v" class="h-4 w-4 accent-evergreen" /> {{ l }}
        </label>
      </fieldset>
      <template #footer>
        <button class="btn-secondary" @click="reportTarget = null">Cancel</button>
        <button class="btn-danger" @click="submitReport">Send report</button>
      </template>
    </Modal>
  </div>
</template>
