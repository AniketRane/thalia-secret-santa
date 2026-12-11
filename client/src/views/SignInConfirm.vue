<script setup>
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { LogIn } from 'lucide-vue-next';
import FestiveShell from '@/components/FestiveShell.vue';
import { post } from '@/lib/api.js';
import { resetVault } from '@/lib/vault.js';

const route = useRoute();
const router = useRouter();
const busy = ref(false);
const error = ref('');
const token = typeof route.query.token === 'string' ? route.query.token : '';

async function signIn() {
  busy.value = true;
  error.value = '';
  try {
    await post('/api/auth/signin/verify', { token });
    resetVault();
    router.replace('/app');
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
        <LogIn class="h-8 w-8" aria-hidden="true" />
      </span>
      <h1 class="mt-5 text-3xl font-semibold">Welcome back</h1>
      <p class="mt-2 text-moss">Press the button to finish signing in on this device.</p>
      <button class="btn-primary mt-7 w-full" :disabled="busy || !token" @click="signIn">
        {{ busy ? 'Signing in…' : 'Sign me in' }}
      </button>
      <div v-if="error" class="mt-5 rounded-2xl bg-berry-50 p-4 text-sm text-berry-700" role="alert">
        {{ error }}
        <RouterLink to="/" class="link mt-2 block">Request a new code</RouterLink>
      </div>
    </section>
  </FestiveShell>
</template>
