<script setup>
import Snowfall from './Snowfall.vue';
import BrandMark from './BrandMark.vue';
import { REPO_URL } from '@/lib/ui.js';
</script>

<template>
  <div class="bg-festive relative flex min-h-dvh flex-col overflow-hidden text-white">
    <Snowfall />
    <header class="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
      <RouterLink to="/" class="rounded-xl" aria-label="Thalia Secret Santa home"><BrandMark light /></RouterLink>
      <slot name="header-action" />
    </header>
    <main id="main" class="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-5 pb-12 sm:px-8">
      <slot />
    </main>
    <footer class="relative z-10 px-5 pb-6 text-center text-xs text-white/60">
      Thalia Technologies Pvt. Ltd. · Made with care (and a little tinsel)
      · <a :href="REPO_URL" target="_blank" rel="noopener noreferrer" class="underline underline-offset-4 hover:text-white">Open source on GitHub</a>
    </footer>
  </div>
</template>
