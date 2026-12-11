<script setup>
/**
 * Lightweight decorative snowfall on a canvas. Disabled for prefers-reduced-motion, paused when
 * the tab is hidden, never intercepts clicks and is hidden from assistive technology.
 */
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { reducedMotion } from '@/lib/ui.js';

const props = defineProps({ density: { type: Number, default: 70 } });
const canvas = ref(null);
let raf = 0;
let flakes = [];
let ctx;
let w = 0;
let h = 0;

function resize() {
  const c = canvas.value;
  if (!c) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  w = c.clientWidth;
  h = c.clientHeight;
  c.width = w * dpr;
  c.height = h * dpr;
  ctx = c.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  const count = Math.round((props.density * w) / 1200) + 12;
  flakes = Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: Math.random() * 2.2 + 0.8,
    s: Math.random() * 0.5 + 0.25,
    d: Math.random() * Math.PI * 2,
    o: Math.random() * 0.5 + 0.35,
  }));
}

function frame() {
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  for (const f of flakes) {
    f.y += f.s;
    f.d += 0.01;
    f.x += Math.sin(f.d) * 0.3;
    if (f.y > h + 5) {
      f.y = -5;
      f.x = Math.random() * w;
    }
    ctx.beginPath();
    ctx.fillStyle = `rgba(255,255,255,${f.o})`;
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
  raf = requestAnimationFrame(frame);
}

function start() {
  stop();
  if (reducedMotion.value || document.hidden || !ctx) return;
  raf = requestAnimationFrame(frame);
}

function stop() {
  cancelAnimationFrame(raf);
  raf = 0;
}

const onVisibility = () => (document.hidden ? stop() : start());

onMounted(() => {
  if (typeof window === 'undefined' || !canvas.value?.getContext) return;
  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVisibility);
  start();
});

watch(reducedMotion, (v) => (v ? (stop(), ctx?.clearRect(0, 0, w, h)) : start()));

onBeforeUnmount(() => {
  stop();
  window.removeEventListener('resize', resize);
  document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<template>
  <canvas v-if="!reducedMotion" ref="canvas" class="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
</template>
