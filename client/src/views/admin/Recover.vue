<script setup>
import { ref, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import FestiveShell from '@/components/FestiveShell.vue';
import { post } from '@/lib/api.js';
import { toast } from '@/lib/ui.js';

const route = useRoute();
const router = useRouter();
const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : ''));
const email = ref('');
const password = ref('');
const confirm = ref('');
const busy = ref(false);
const sent = ref(false);
const error = ref('');

async function requestReset() {
  busy.value = true;
  error.value = '';
  try {
    await post('/api/admin/auth/forgot', { email: email.value });
    sent.value = true;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function reset() {
  if (password.value !== confirm.value) {
    error.value = 'The passwords don’t match.';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await post('/api/admin/auth/reset', { token: token.value, password: password.value });
    toast('Password updated. Please sign in.');
    router.replace('/admin/login');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <FestiveShell>
    <section class="card animate-fade-up mx-auto w-full max-w-md p-8 text-charcoal">
      <span class="eyebrow">Organisers only</span>
      <template v-if="token">
        <h1 class="mt-2 text-3xl font-semibold">Choose a new password</h1>
        <form class="mt-6 space-y-4" @submit.prevent="reset">
          <div>
            <label for="new-pw" class="label">New password</label>
            <input id="new-pw" v-model="password" type="password" class="input" autocomplete="new-password" minlength="12" required aria-describedby="pw-hint" />
            <p id="pw-hint" class="hint">At least 12 characters, using three of: lowercase, uppercase, numbers, symbols.</p>
          </div>
          <div>
            <label for="new-pw2" class="label">Repeat password</label>
            <input id="new-pw2" v-model="confirm" type="password" class="input" autocomplete="new-password" required />
          </div>
          <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
          <button class="btn-green w-full" :disabled="busy">{{ busy ? 'Saving…' : 'Set new password' }}</button>
        </form>
      </template>
      <template v-else>
        <h1 class="mt-2 text-3xl font-semibold">Reset your password</h1>
        <p v-if="sent" class="mt-4 rounded-2xl bg-pine-50 p-4 text-sm text-pine" role="status">
          If that address belongs to an organiser, a reset link is on its way. It expires in 30 minutes.
        </p>
        <form v-else class="mt-6 space-y-4" @submit.prevent="requestReset">
          <div>
            <label for="r-email" class="label">Organiser email</label>
            <input id="r-email" v-model.trim="email" type="email" class="input" autocomplete="username" required />
          </div>
          <p v-if="error" class="text-sm font-medium text-berry-700" role="alert">{{ error }}</p>
          <button class="btn-green w-full" :disabled="busy">{{ busy ? 'Sending…' : 'Email me a reset link' }}</button>
        </form>
      </template>
      <RouterLink to="/admin/login" class="link mt-5 block text-center text-sm">Back to sign in</RouterLink>
    </section>
  </FestiveShell>
</template>
