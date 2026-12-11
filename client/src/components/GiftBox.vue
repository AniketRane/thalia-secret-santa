<script setup>
/**
 * Wrapped present that opens. Purely decorative (aria-hidden); the accessible control is the
 * button rendered by the parent. With reduced motion the box simply swaps state without animating.
 */
import { reducedMotion } from '@/lib/ui.js';

defineProps({ open: { type: Boolean, default: false }, size: { type: Number, default: 220 } });
</script>

<template>
  <div
    class="gift relative select-none"
    :class="{ 'is-open': open, 'no-motion': reducedMotion }"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  >
    <svg viewBox="0 0 200 200" class="absolute inset-0 h-full w-full overflow-visible">
      <defs>
        <linearGradient id="box" x1="0" x2="1">
          <stop offset="0" stop-color="#9a2830" />
          <stop offset="0.5" stop-color="#b8323c" />
          <stop offset="1" stop-color="#9a2830" />
        </linearGradient>
        <linearGradient id="lid" x1="0" x2="1">
          <stop offset="0" stop-color="#b8323c" />
          <stop offset="0.5" stop-color="#d04450" />
          <stop offset="1" stop-color="#b8323c" />
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" stop-color="#ffe9b8" stop-opacity="0.95" />
          <stop offset="1" stop-color="#ffe9b8" stop-opacity="0" />
        </radialGradient>
      </defs>
      <!-- glow that appears when opened -->
      <circle class="glow" cx="100" cy="92" r="90" fill="url(#glow)" />
      <!-- sparkles -->
      <g class="sparkles" fill="#d6ad60">
        <path d="M40 40l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" />
        <path d="M160 30l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
        <path d="M170 95l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
        <path d="M28 105l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" />
      </g>
      <!-- box -->
      <ellipse cx="100" cy="186" rx="70" ry="8" fill="#123b2a" opacity="0.15" />
      <rect x="35" y="92" width="130" height="92" rx="8" fill="url(#box)" />
      <rect x="92" y="92" width="16" height="92" fill="#d6ad60" />
      <rect x="35" y="92" width="130" height="10" fill="#000" opacity="0.08" />
      <!-- lid -->
      <g class="lid">
        <rect x="26" y="70" width="148" height="28" rx="7" fill="url(#lid)" />
        <rect x="92" y="70" width="16" height="28" fill="#e2bf79" />
        <path d="M100 70c-10-26-46-30-40-8 3 10 24 10 40 8z" fill="none" stroke="#d6ad60" stroke-width="9" stroke-linejoin="round" />
        <path d="M100 70c10-26 46-30 40-8-3 10-24 10-40 8z" fill="none" stroke="#d6ad60" stroke-width="9" stroke-linejoin="round" />
        <circle cx="100" cy="70" r="8" fill="#e2bf79" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.gift .lid {
  transform-box: fill-box;
  transform-origin: 85% 100%;
  transition: transform 0.9s cubic-bezier(0.3, 1.4, 0.5, 1);
}
.gift:not(.is-open):not(.no-motion) {
  animation: wiggle 2.8s ease-in-out infinite;
}
.gift.is-open .lid {
  transform: translate(26px, -70px) rotate(24deg);
}
.gift .glow,
.gift .sparkles {
  opacity: 0;
  transition: opacity 0.8s ease 0.3s;
}
.gift.is-open .glow,
.gift.is-open .sparkles {
  opacity: 1;
}
.gift.no-motion .lid,
.gift.no-motion .glow,
.gift.no-motion .sparkles {
  transition: none;
}
@keyframes wiggle {
  0%,
  86%,
  100% {
    transform: rotate(0);
  }
  89% {
    transform: rotate(-3deg);
  }
  92% {
    transform: rotate(3deg);
  }
  95% {
    transform: rotate(-2deg);
  }
}
</style>
