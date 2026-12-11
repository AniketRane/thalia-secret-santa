<script setup>
import SiteFooter from '@/components/SiteFooter.vue';
import { computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { LayoutDashboard, Users, Shuffle, Mail, Settings2, History, UserCog, LogOut, CalendarRange, ShieldCheck } from 'lucide-vue-next';
import BrandMark from '@/components/BrandMark.vue';
import { adminState, loadEvents, resetAdmin, EVENT_STATUS } from '@/lib/admin.js';
import { post } from '@/lib/api.js';

const route = useRoute();
const router = useRouter();
const eventId = computed(() => route.params.id);
const current = computed(() => adminState.events.find((e) => String(e.id) === String(eventId.value)));

onMounted(() => loadEvents().catch(() => {}));
watch(eventId, () => loadEvents().catch(() => {}));

const eventNav = computed(() =>
  eventId.value
    ? [
        { name: 'admin-dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { name: 'admin-participants', label: 'Participants', icon: Users },
        { name: 'admin-draw', label: 'Draw', icon: Shuffle },
        { name: 'admin-comms', label: 'Reminders & emails', icon: Mail },
        { name: 'admin-settings', label: 'Event settings', icon: Settings2 },
        { name: 'admin-activity', label: 'Activity', icon: History },
      ]
    : [],
);

function chooseEvent(e) {
  const id = e.target.value;
  if (id) router.push({ name: route.params.id ? route.name : 'admin-dashboard', params: { id } });
  else router.push({ name: 'admin-events' });
}

async function signOut() {
  await post('/api/admin/auth/logout').catch(() => {});
  resetAdmin();
  router.push('/admin/login');
}
</script>

<template>
  <div class="bg-paper min-h-dvh">
    <header class="bg-festive text-white">
      <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <RouterLink to="/admin/events" class="rounded-xl" aria-label="Events"><BrandMark light compact /></RouterLink>
        <div class="flex flex-wrap items-center gap-2">
          <label for="event-switch" class="sr-only">Current event</label>
          <select
            id="event-switch"
            class="max-w-72 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white focus:outline-none focus:ring-2 focus:ring-gold"
            :value="eventId ?? ''"
            @change="chooseEvent"
          >
            <option value="" class="text-charcoal">All events</option>
            <option v-for="e in adminState.events" :key="e.id" :value="String(e.id)" class="text-charcoal">{{ e.title }}</option>
          </select>
          <RouterLink to="/admin/account" class="btn btn-sm text-white hover:bg-white/10"><UserCog class="h-4 w-4" aria-hidden="true" /> {{ adminState.admin?.name }}</RouterLink>
          <button class="btn btn-sm text-white hover:bg-white/10" @click="signOut"><LogOut class="h-4 w-4" aria-hidden="true" /><span class="sr-only sm:not-sr-only">Sign out</span></button>
        </div>
      </div>
      <div class="ribbon-rule" aria-hidden="true" />
    </header>

    <div class="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div v-if="current" class="mb-5 flex flex-wrap items-center gap-3">
        <CalendarRange class="h-5 w-5 text-gold-700" aria-hidden="true" />
        <span class="font-display text-2xl font-semibold text-evergreen">{{ current.title }}</span>
        <span :class="['badge', EVENT_STATUS[current.status]?.tone]">{{ EVENT_STATUS[current.status]?.label }}</span>
      </div>
      <nav v-if="eventNav.length" class="-mx-4 mb-6 overflow-x-auto px-4" aria-label="Event sections">
        <ul class="flex min-w-max gap-1 rounded-full bg-white p-1 shadow-soft ring-1 ring-cream-200">
          <li v-for="item in eventNav" :key="item.name">
            <RouterLink
              :to="{ name: item.name, params: { id: eventId } }"
              class="flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-moss hover:bg-pine-50 hover:text-evergreen"
              exact-active-class="!bg-evergreen !text-white"
            >
              <component :is="item.icon" class="h-4 w-4" aria-hidden="true" /> {{ item.label }}
            </RouterLink>
          </li>
        </ul>
      </nav>
      <main id="main">
        <RouterView />
      </main>
      <p class="mt-10 flex items-center justify-center gap-2 text-center text-xs text-moss">
        <ShieldCheck class="h-4 w-4" aria-hidden="true" /> Organisers can see participation status only. Assignments, messages and wishlists are
        stored encrypted.
      </p>
      <SiteFooter class="mt-3" />
    </div>
  </div>
</template>
