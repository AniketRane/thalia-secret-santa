import { reactive, ref, onMounted, onBeforeUnmount } from 'vue';

/* ------------------------------------------------------------------------- toasts */

export const toasts = reactive([]);
let nextId = 1;

export function toast(message, { type = 'success', timeout = 4500 } = {}) {
  const id = nextId++;
  toasts.push({ id, message, type });
  if (timeout) setTimeout(() => dismissToast(id), timeout);
}
toast.error = (message) => toast(message, { type: 'error', timeout: 7000 });
toast.info = (message) => toast(message, { type: 'info' });

export function dismissToast(id) {
  const i = toasts.findIndex((t) => t.id === id);
  if (i !== -1) toasts.splice(i, 1);
}

/* ------------------------------------------------------------------ reduced motion */

const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
export const reducedMotion = ref(Boolean(mq?.matches));
mq?.addEventListener?.('change', (e) => {
  reducedMotion.value = e.matches;
});

/* --------------------------------------------------------------------- formatting */

export function formatDate(iso, { time = true } = {}) {
  if (!iso) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', ...(time ? { timeStyle: 'short' } : {}) }).format(new Date(iso));
}

export function formatLongDate(iso) {
  if (!iso) return null;
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}

export function relativeTime(iso) {
  if (!iso) return '';
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export function formatBudget(budget) {
  if (!budget) return null;
  const { min, max, currency = 'INR' } = budget;
  const fmt = (n) => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  if (min && max) return `${fmt(min)} – ${fmt(max)}`;
  if (max) return `Up to ${fmt(max)}`;
  if (min) return `From ${fmt(min)}`;
  return null;
}

/** "Now" that re-renders every `ms` — for countdowns. */
export function useNow(ms = 1000) {
  const now = ref(Date.now());
  let t;
  onMounted(() => {
    t = setInterval(() => (now.value = Date.now()), ms);
  });
  onBeforeUnmount(() => clearInterval(t));
  return now;
}

export function countdownParts(targetIso, nowMs) {
  if (!targetIso) return null;
  let s = Math.max(0, Math.floor((new Date(targetIso).getTime() - nowMs) / 1000));
  const days = Math.floor(s / 86400);
  s -= days * 86400;
  const hours = Math.floor(s / 3600);
  s -= hours * 3600;
  const minutes = Math.floor(s / 60);
  return { days, hours, minutes, seconds: s - minutes * 60, done: new Date(targetIso).getTime() <= nowMs };
}

export function download(filename, content, type = 'text/plain') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** ISO string -> value for <input type="datetime-local"> (local time). */
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v) {
  return v ? new Date(v).toISOString() : null;
}

/** Public source code: lets anyone verify how the draw works. */
export const REPO_URL = 'https://github.com/AniketRane/thalia-secret-santa';
