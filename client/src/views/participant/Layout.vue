<script setup>
import SiteFooter from '@/components/SiteFooter.vue';
import { computed, ref, watch, onMounted, onUnmounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { Home, Gift, MessagesSquare, Heart, Settings, LogOut, Mail, X } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import { vault, resetVault, refreshUnread, messagingActive } from '@/lib/vault.js';
import { post } from '@/lib/api.js';

const router = useRouter();
const route = useRoute();
const me = computed(() => vault.me);
const drawn = computed(() => ['drawn', 'completed'].includes(me.value?.event.status));
const nav = computed(() =>
  [
    { to: '/app', label: 'Home', icon: Home, exact: true },
    { to: '/app/reveal', label: 'My recipient', icon: Gift },
    me.value?.event.messagingEnabled && drawn.value ? { to: '/app/messages', label: 'Messages', icon: MessagesSquare, badge: totalUnread.value } : null,
    me.value?.event.wishlistEnabled ? { to: '/app/wishlist', label: 'Wishlist', icon: Heart } : null,
    { to: '/app/settings', label: 'Settings', icon: Settings },
  ].filter(Boolean),
);
const showNav = computed(() => Boolean(me.value));

/* ------------------------------------------------------------ unread anonymous messages */
const totalUnread = computed(() => vault.unread.giving + vault.unread.receiving);
const unreadTab = computed(() => (vault.unread.receiving ? 'receiving' : 'giving'));
const dismissedAt = ref(0); // hide the banner until more messages arrive
const showBanner = computed(() => totalUnread.value > dismissedAt.value && route.name !== 'messages');
const unreadFrom = computed(() =>
  vault.unread.receiving && vault.unread.giving
    ? 'from your Secret Santa and your recipient'
    : vault.unread.receiving
      ? 'from your Secret Santa'
      : 'from your recipient',
);
const unreadLabel = (n) => `${n} unread anonymous ${n === 1 ? 'message' : 'messages'}`;

function refresh() {
  if (messagingActive() && document.visibilityState === 'visible') refreshUnread();
}
let timer = null;
onMounted(() => {
  refresh();
  timer = setInterval(refresh, 60_000);
  document.addEventListener('visibilitychange', refresh);
});
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refresh);
});
watch(() => route.fullPath, refresh);
watch(totalUnread, (n) => {
  if (n < dismissedAt.value) dismissedAt.value = n;
});

async function signOut() {
  await post('/api/auth/logout').catch(() => {});
  resetVault();
  router.push('/');
}
</script>

<template>
  <div class="bg-paper min-h-dvh pb-24 md:pb-10">
    <header class="sticky top-0 z-30 border-b border-cream-200/80 bg-snow/90 backdrop-blur">
      <div class="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <RouterLink to="/app" class="rounded-xl" aria-label="Home"><BrandMark compact /></RouterLink>
        <nav v-if="showNav" class="hidden items-center gap-1 md:flex" aria-label="Main">
          <RouterLink
            v-for="item in nav"
            :key="item.to"
            :to="item.to"
            class="rounded-full px-3.5 py-2 text-sm font-semibold text-moss hover:bg-pine-50 hover:text-evergreen"
            :exact-active-class="item.exact ? '!bg-evergreen !text-white' : ''"
            :active-class="item.exact ? '' : '!bg-evergreen !text-white'"
          >
            {{ item.label }}
            <span v-if="item.badge" class="ml-1 inline-grid min-w-5 place-items-center rounded-full bg-berry px-1.5 text-[11px] leading-5 text-white">
              {{ item.badge > 99 ? '99+' : item.badge }}<span class="sr-only"> unread</span>
            </span>
          </RouterLink>
        </nav>
        <button class="btn-ghost btn-sm" @click="signOut"><LogOut class="h-4 w-4" aria-hidden="true" /> <span class="hidden sm:inline">Sign out</span></button>
      </div>
      <div class="ribbon-rule" aria-hidden="true" />
    </header>

    <div aria-live="polite">
      <div v-if="showBanner" class="border-b border-berry-100 bg-berry-50" data-testid="unread-banner">
        <div class="mx-auto flex max-w-5xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-berry text-white"><Mail class="h-4 w-4" aria-hidden="true" /></span>
          <p class="flex-1 text-sm text-charcoal">
            You have <strong class="text-berry-700">{{ unreadLabel(totalUnread) }}</strong>
<span class="hidden sm:inline">{{ ' ' + unreadFrom }}</span>.
          </p>
          <RouterLink :to="{ path: '/app/messages', query: { tab: unreadTab } }" class="btn-primary btn-sm shrink-0">Read now</RouterLink>
          <button class="btn-ghost btn-sm shrink-0 !px-2" aria-label="Dismiss" @click="dismissedAt = totalUnread"><X class="h-4 w-4" aria-hidden="true" /></button>
        </div>
      </div>
    </div>

    <main id="main" class="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <RouterView />
    </main>

    <SiteFooter class="pb-2" />

    <!-- Mobile tab bar -->
    <nav
      v-if="showNav"
      class="fixed inset-x-0 bottom-0 z-30 border-t border-cream-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="Main"
    >
      <ul class="mx-auto flex max-w-md justify-around">
        <li v-for="item in nav" :key="item.to" class="flex-1">
          <RouterLink
            :to="item.to"
            class="flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold text-moss"
            :exact-active-class="item.exact ? '!text-berry' : ''"
            :active-class="item.exact ? '' : '!text-berry'"
          >
            <span class="relative">
              <component :is="item.icon" class="h-5 w-5" aria-hidden="true" />
              <span
                v-if="item.badge"
                class="absolute -top-1.5 -right-2.5 grid min-w-4 place-items-center rounded-full bg-berry px-1 text-[10px] leading-4 text-white ring-2 ring-white"
              >
                {{ item.badge > 99 ? '99+' : item.badge }}
              </span>
            </span>
            {{ item.label }}<span v-if="item.badge" class="sr-only">, {{ unreadLabel(item.badge) }}</span>
          </RouterLink>
        </li>
      </ul>
    </nav>
  </div>
</template>
