<script setup>
/**
 * Invitation landing page. The token is only consumed when the person presses the button
 * (POST), so corporate link scanners that pre-fetch links cannot use it up.
 */
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MailCheck } from 'lucide-vue-next';
import FestiveShell from '@/components/FestiveShell.vue';
import { post } from '@/lib/api.js';
import { resetVault } from '@/lib/vault.js';

const route = useRoute();
const router = useRouter();
const busy = ref(false);
const error = ref('');
const token = typeof route.query.token === 'string' ? route.query.token : '';

async function verify() {
  busy.value = true;
  error.value = '';
  try {
    const res = await post('/api/auth/invite/verify', { token });
    resetVault();
    // Remove the token from the address bar and history.
    router.replace(res.firstTime ? '/app/welcome' : '/app');
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <FestiveShell>
    <section class="card animate-fade-up mx-auto w-full max-w-md p-8 text-center text-charcoal">
      <span class="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-pine-50 text-pine">
        <MailCheck class="h-8 w-8" aria-hidden="true" />
      </span>
      <h1 class="mt-5 text-3xl font-semibold">You’re invited!</h1>
      <p class="mt-2 text-moss">Confirm your work email to join Thalia Secret Santa.</p>
      <p v-if="!token" class="mt-6 rounded-2xl bg-berry-50 p-4 text-sm text-berry-700" role="alert">
        This link is incomplete. Please open the full link from your invitation email, or
        <RouterLink to="/" class="link">sign in with a code</RouterLink>.
      </p>
      <template v-else>
        <button class="btn-primary mt-7 w-full" :disabled="busy" @click="verify">
          {{ busy ? 'Verifying…' : 'Verify my email & join' }}
        </button>
        <div v-if="error" class="mt-5 rounded-2xl bg-berry-50 p-4 text-sm text-berry-700" role="alert">
          {{ error }}
          <RouterLink to="/" class="link mt-2 block">Get a sign-in code instead</RouterLink>
        </div>
      </template>
    </section>
  </FestiveShell>
</template>
