import { reactive } from 'vue';
import { get } from './api.js';

export const adminState = reactive({ admin: null, events: [], loaded: false });

export async function loadAdmin() {
  const res = await get('/api/admin/me');
  adminState.admin = res.admin;
  adminState.loaded = true;
  return res.admin;
}

export async function loadEvents() {
  const res = await get('/api/admin/events');
  adminState.events = res.events;
  return res.events;
}

export function resetAdmin() {
  adminState.admin = null;
  adminState.events = [];
  adminState.loaded = false;
}

export const EVENT_STATUS = {
  draft: { label: 'Draft', tone: 'bg-cream text-moss ring-cream-200' },
  open: { label: 'Open', tone: 'bg-pine-50 text-pine ring-pine-100' },
  drawn: { label: 'Drawn', tone: 'bg-berry-50 text-berry-700 ring-berry/20' },
  completed: { label: 'Completed', tone: 'bg-evergreen text-white ring-evergreen' },
};
