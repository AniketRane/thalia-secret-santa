<script setup>
import { Snowflake } from 'lucide-vue-next';
import FestiveShell from '@/components/FestiveShell.vue';
</script>

<template>
  <FestiveShell>
    <section class="mx-auto max-w-md text-center">
      <Snowflake class="mx-auto h-14 w-14 text-gold" aria-hidden="true" />
      <h1 class="mt-5 text-4xl font-semibold !text-white">Lost in the snow</h1>
      <p class="mt-3 text-white/75">We couldn’t find that page. It may have melted away.</p>
      <RouterLink to="/" class="btn-primary mt-8">Back to Thalia Secret Santa</RouterLink>
    </section>
  </FestiveShell>
</template>
