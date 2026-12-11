<script setup>
import { ref, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MailCheck, Gift, MessagesSquare, ShieldCheck, ArrowLeft } from 'lucide-vue-next';
import FestiveShell from '@/components/FestiveShell.vue';
import { post } from '@/lib/api.js';
import { safeNext } from '@/router.js';
import { resetVault } from '@/lib/vault.js';

const route = useRoute();
const router = useRouter();
const step = ref('email');
const email = ref('');
const code = ref('');
const busy = ref(false);
const error = ref('');
const codeInput = ref(null);

async function requestCode() {
  error.value = '';
  busy.value = true;
  try {
    await post('/api/auth/signin/request', { email: email.value });
    step.value = 'code';
    await nextTick();
    codeInput.value?.focus();
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function verifyCode() {
  error.value = '';
  busy.value = true;
  try {
    await post('/api/auth/signin/verify', { email: email.value, code: code.value.replace(/\D/g, '') });
    resetVault();
    router.push(safeNext(route.query.next, '/app'));
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

const steps = [
  { icon: MailCheck, title: 'Verify your email', text: 'Follow the link in your invitation to join the exchange.' },
  { icon: Gift, title: 'Unwrap your recipient', text: 'After the draw, reveal who you’ll be surprising.' },
  { icon: MessagesSquare, title: 'Chat anonymously', text: 'Drop hints and ask questions — your identity stays secret.' },
];
</script>

<template>
  <FestiveShell>
    <template #header-action>
      <RouterLink to="/admin/login" class="rounded-full px-3 py-2 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white">
        Organisers
      </RouterLink>
    </template>

    <div class="grid w-full items-center gap-10 lg:grid-cols-[1.15fr_1fr]">
      <section class="animate-fade-up">
        <p class="eyebrow !text-gold">Thalia Technologies Pvt. Ltd. · Christmas {{ new Date().getFullYear() }}</p>
        <h1 class="mt-4 text-4xl leading-[1.1] font-semibold !text-white sm:text-6xl">
          A little mystery.<br />
          <span class="text-gold">A lot of Christmas cheer.</span>
        </h1>
        <p class="mt-5 max-w-xl text-lg text-white/80">
          Welcome to Thalia Secret Santa — the office gift exchange where the only person who knows your recipient is you.
        </p>
        <ul class="mt-8 grid gap-4 sm:grid-cols-3">
          <li v-for="s in steps" :key="s.title" class="rounded-2xl bg-white/[0.07] p-4 ring-1 ring-white/10">
            <component :is="s.icon" class="h-6 w-6 text-gold" aria-hidden="true" />
            <h2 class="mt-3 font-sans text-sm font-semibold !text-white">{{ s.title }}</h2>
            <p class="mt-1 text-sm text-white/70">{{ s.text }}</p>
          </li>
        </ul>
      </section>

      <section class="card animate-fade-up p-6 text-charcoal sm:p-8" aria-labelledby="signin-title">
        <template v-if="step === 'email'">
          <h2 id="signin-title" class="text-2xl font-semibold">Sign in</h2>
          <p class="mt-1.5 text-sm text-moss">Use your work email. We’ll send you a one-time code — no passwords to remember.</p>
          <form class="mt-6 space-y-4" @submit.prevent="requestCode">
            <div>
              <label for="email" class="label">Work email</label>
              <input id="email" v-model.trim="email" type="email" class="input" autocomplete="email" required placeholder="you@thalia.example" />
            </div>
            <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
            <button class="btn-primary w-full" :disabled="busy || !email">
              {{ busy ? 'Sending…' : 'Email me a sign-in code' }}
            </button>
          </form>
          <p class="mt-5 text-xs text-moss">
            Only invited colleagues can join. First time here? Use the “Verify my email” button in your invitation.
          </p>
        </template>

        <template v-else>
          <button class="btn-ghost btn-sm -ml-3 mb-2" @click="step = 'email'"><ArrowLeft class="h-4 w-4" aria-hidden="true" /> Back</button>
          <h2 id="signin-title" class="text-2xl font-semibold">Check your inbox</h2>
          <p class="mt-1.5 text-sm text-moss" role="status">
            If <strong class="text-charcoal">{{ email }}</strong> is invited, we’ve sent an 8-digit code. It expires in 15 minutes.
          </p>
          <form class="mt-6 space-y-4" @submit.prevent="verifyCode">
            <div>
              <label for="code" class="label">Sign-in code</label>
              <input
                id="code"
                ref="codeInput"
                v-model="code"
                class="input text-center font-mono text-2xl tracking-[0.35em]"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="9"
                required
                placeholder="••••••••"
              />
            </div>
            <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
            <button class="btn-primary w-full" :disabled="busy || code.replace(/\D/g, '').length !== 8">
              {{ busy ? 'Checking…' : 'Sign in' }}
            </button>
          </form>
          <button class="link mt-4 text-sm" :disabled="busy" @click="requestCode">Send a new code</button>
        </template>

        <div class="mt-6 flex items-start gap-2 rounded-2xl bg-pine-50 p-3 text-xs text-pine">
          <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Assignments are stored encrypted. Not even the organisers can see who drew whom.</span>
        </div>
      </section>
    </div>
  </FestiveShell>
</template>
