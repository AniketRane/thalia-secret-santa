<script setup>
import { ref, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ShieldCheck } from 'lucide-vue-next';
import FestiveShell from '@/components/FestiveShell.vue';
import { post } from '@/lib/api.js';
import { adminState, resetAdmin } from '@/lib/admin.js';
import { safeNext } from '@/router.js';

const route = useRoute();
const router = useRouter();
const email = ref('');
const password = ref('');
const code = ref('');
const mfa = ref(false);
const busy = ref(false);
const error = ref('');
const codeInput = ref(null);

async function login() {
  busy.value = true;
  error.value = '';
  try {
    const res = await post('/api/admin/auth/login', { email: email.value, password: password.value });
    password.value = '';
    if (res.mfaRequired) {
      mfa.value = true;
      await nextTick();
      codeInput.value?.focus();
    } else done(res.admin);
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function verify() {
  busy.value = true;
  error.value = '';
  try {
    const res = await post('/api/admin/auth/mfa', { code: code.value.replace(/\s/g, '') });
    done(res.admin);
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

function done(admin) {
  resetAdmin();
  adminState.admin = admin;
  router.push(safeNext(route.query.next, '/admin/events'));
}
</script>

<template>
  <FestiveShell>
    <section class="card animate-fade-up mx-auto w-full max-w-md p-8 text-charcoal" aria-labelledby="admin-login-title">
      <span class="eyebrow">Organisers only</span>
      <h1 id="admin-login-title" class="mt-2 text-3xl font-semibold">{{ mfa ? 'Two-step verification' : 'Organiser sign in' }}</h1>

      <form v-if="!mfa" class="mt-6 space-y-4" @submit.prevent="login">
        <div>
          <label for="a-email" class="label">Email</label>
          <input id="a-email" v-model.trim="email" type="email" class="input" autocomplete="username" required />
        </div>
        <div>
          <label for="a-password" class="label">Password</label>
          <input id="a-password" v-model="password" type="password" class="input" autocomplete="current-password" required />
        </div>
        <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
        <button class="btn-green w-full" :disabled="busy">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
        <RouterLink to="/admin/forgot-password" class="link block text-center text-sm">Forgot your password?</RouterLink>
      </form>

      <form v-else class="mt-6 space-y-4" @submit.prevent="verify">
        <p class="text-sm text-moss">Enter the 6-digit code from your authenticator app.</p>
        <div>
          <label for="a-code" class="label">Authentication code</label>
          <input
            id="a-code"
            ref="codeInput"
            v-model="code"
            class="input text-center font-mono text-2xl tracking-[0.4em]"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="7"
            required
          />
        </div>
        <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
        <button class="btn-green w-full" :disabled="busy">{{ busy ? 'Verifying…' : 'Verify' }}</button>
      </form>

      <p class="mt-6 flex gap-2 rounded-2xl bg-pine-50 p-3 text-xs text-pine">
        <ShieldCheck class="h-4 w-4 shrink-0" aria-hidden="true" />
        Organisers manage the event and see participation status — never who drew whom, and never messages.
      </p>
    </section>
  </FestiveShell>
</template>
