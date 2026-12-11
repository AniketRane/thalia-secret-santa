<script setup>
import { ref } from 'vue';
import { ShieldCheck, KeyRound, MailCheck, Smartphone } from 'lucide-vue-next';
import { post } from '@/lib/api.js';
import { adminState, loadAdmin } from '@/lib/admin.js';
import { toast } from '@/lib/ui.js';

const pw = ref({ currentPassword: '', newPassword: '', confirm: '' });
const pwBusy = ref(false);
const mfaSetup = ref(null);
const mfaCode = ref('');
const disable = ref({ password: '', code: '' });
const testBusy = ref(false);

async function changePassword() {
  if (pw.value.newPassword !== pw.value.confirm) return toast.error('The new passwords don’t match.');
  pwBusy.value = true;
  try {
    await post('/api/admin/me/password', { currentPassword: pw.value.currentPassword, newPassword: pw.value.newPassword });
    pw.value = { currentPassword: '', newPassword: '', confirm: '' };
    toast('Password changed. Other sessions were signed out.');
  } catch (e) {
    toast.error(e.message);
  } finally {
    pwBusy.value = false;
  }
}

async function startMfa() {
  try {
    mfaSetup.value = await post('/api/admin/me/mfa/setup');
  } catch (e) {
    toast.error(e.message);
  }
}
async function enableMfa() {
  try {
    await post('/api/admin/me/mfa/enable', { code: mfaCode.value });
    mfaSetup.value = null;
    mfaCode.value = '';
    await loadAdmin();
    toast('Two-factor authentication is on.');
  } catch (e) {
    toast.error(e.message);
  }
}
async function disableMfa() {
  try {
    await post('/api/admin/me/mfa/disable', disable.value);
    disable.value = { password: '', code: '' };
    await loadAdmin();
    toast('Two-factor authentication turned off.');
  } catch (e) {
    toast.error(e.message);
  }
}
async function sendTest() {
  testBusy.value = true;
  try {
    const res = await post('/api/admin/email-test');
    toast(res.driver === 'log' ? `Test email stored in the dev mailbox (/dev/mailbox).` : `Test email sent to ${res.to}.`);
  } catch (e) {
    toast.error(e.message);
  } finally {
    testBusy.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-3xl font-semibold">Your account</h1>
      <p class="mt-1 text-moss">{{ adminState.admin?.name }} · {{ adminState.admin?.email }}</p>
    </header>

    <div class="grid gap-6 lg:grid-cols-2">
      <section class="card card-pad">
        <h2 class="flex items-center gap-2 text-xl font-semibold"><Smartphone class="h-5 w-5 text-gold-700" aria-hidden="true" /> Two-factor authentication</h2>
        <template v-if="adminState.admin?.mfaEnabled">
          <p class="mt-3 flex items-center gap-2 text-sm font-semibold text-pine"><ShieldCheck class="h-5 w-5" aria-hidden="true" /> Enabled</p>
          <form class="mt-4 space-y-3" @submit.prevent="disableMfa">
            <p class="text-sm text-moss">To turn it off, confirm your password and a current code.</p>
            <label for="d-pw" class="label">Password</label>
            <input id="d-pw" v-model="disable.password" type="password" class="input" autocomplete="current-password" required />
            <label for="d-code" class="label">Authenticator code</label>
            <input id="d-code" v-model="disable.code" class="input font-mono" inputmode="numeric" maxlength="6" required />
            <button class="btn-danger">Turn off</button>
          </form>
        </template>
        <template v-else-if="mfaSetup">
          <ol class="mt-3 list-decimal space-y-3 pl-5 text-sm">
            <li>Scan this QR code with an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…).</li>
            <li>
              Can’t scan? Enter this key manually:
              <code class="mt-1 block rounded-lg bg-cream px-2 py-1 font-mono text-xs break-all">{{ mfaSetup.secret }}</code>
            </li>
            <li>Enter the 6-digit code shown in the app.</li>
          </ol>
          <img :src="mfaSetup.qrDataUrl" alt="QR code for setting up two-factor authentication" class="mt-4 h-44 w-44 rounded-2xl border border-cream-200 p-2" />
          <form class="mt-4 flex gap-2" @submit.prevent="enableMfa">
            <label for="mfa-code" class="sr-only">Code from your app</label>
            <input id="mfa-code" v-model="mfaCode" class="input max-w-40 font-mono tracking-widest" inputmode="numeric" maxlength="6" placeholder="123456" required />
            <button class="btn-green">Turn on</button>
          </form>
        </template>
        <template v-else>
          <p class="mt-3 text-sm text-moss">Strongly recommended: protect your organiser account with a code from your phone.</p>
          <button class="btn-green mt-4" @click="startMfa">Set up two-factor authentication</button>
        </template>
      </section>

      <section class="card card-pad">
        <h2 class="flex items-center gap-2 text-xl font-semibold"><KeyRound class="h-5 w-5 text-gold-700" aria-hidden="true" /> Change password</h2>
        <form class="mt-4 space-y-3" @submit.prevent="changePassword">
          <div>
            <label for="c-pw" class="label">Current password</label>
            <input id="c-pw" v-model="pw.currentPassword" type="password" class="input" autocomplete="current-password" required />
          </div>
          <div>
            <label for="n-pw" class="label">New password</label>
            <input id="n-pw" v-model="pw.newPassword" type="password" class="input" autocomplete="new-password" minlength="12" required />
            <p class="hint">At least 12 characters, using three of: lowercase, uppercase, numbers, symbols.</p>
          </div>
          <div>
            <label for="n-pw2" class="label">Repeat new password</label>
            <input id="n-pw2" v-model="pw.confirm" type="password" class="input" autocomplete="new-password" required />
          </div>
          <button class="btn-green" :disabled="pwBusy">{{ pwBusy ? 'Saving…' : 'Change password' }}</button>
        </form>
      </section>

      <section class="card card-pad lg:col-span-2">
        <h2 class="flex items-center gap-2 text-xl font-semibold"><MailCheck class="h-5 w-5 text-gold-700" aria-hidden="true" /> Email configuration</h2>
        <p class="mt-2 text-sm text-moss">Send a single test email to yourself to check the Resend setup. No participant is emailed.</p>
        <button class="btn-secondary mt-4" :disabled="testBusy" @click="sendTest">{{ testBusy ? 'Sending…' : 'Send me a test email' }}</button>
      </section>
    </div>
  </div>
</template>
