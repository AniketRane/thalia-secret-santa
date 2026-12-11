<script setup>
import { ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { History } from 'lucide-vue-next';
import Spinner from '@/components/Spinner.vue';
import EmptyState from '@/components/EmptyState.vue';
import { get } from '@/lib/api.js';
import { formatDate, toast } from '@/lib/ui.js';

const route = useRoute();
const activity = ref(null);
watch(
  () => route.params.id,
  async (id) => {
    try {
      activity.value = (await get(`/api/admin/events/${id}/audit`)).activity;
    } catch (e) {
      toast.error(e.message);
    }
  },
  { immediate: true },
);

function details(meta) {
  return Object.entries(meta)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
    .join(' · ');
}
</script>

<template>
  <div class="space-y-5">
    <header>
      <h1 class="text-3xl font-semibold">Activity</h1>
      <p class="mt-1 text-moss">Every organiser action is recorded here. Entries never include assignments or message contents.</p>
    </header>
    <Spinner v-if="!activity" block />
    <EmptyState v-else-if="!activity.length" title="No activity yet" :icon="History" />
    <div v-else class="table-wrap bg-white">
      <table class="table">
        <thead>
          <tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">Details</th></tr>
        </thead>
        <tbody>
          <tr v-for="a in activity" :key="a.id">
            <td class="text-xs whitespace-nowrap text-moss"><time :datetime="a.at">{{ formatDate(a.at) }}</time></td>
            <td class="font-semibold text-evergreen">{{ a.adminName }}</td>
            <td>{{ a.description }}<template v-if="a.targetName"> — {{ a.targetName }}</template></td>
            <td class="text-xs text-moss">{{ details(a.meta) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
