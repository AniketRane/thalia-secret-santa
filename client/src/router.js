import { createRouter, createWebHistory } from 'vue-router';
import { vault, loadMe } from './lib/vault.js';
import { adminState, loadAdmin } from './lib/admin.js';

const routes = [
  { path: '/', name: 'landing', component: () => import('./views/Landing.vue'), meta: { title: 'Sign in' } },
  { path: '/verify', name: 'verify', component: () => import('./views/Verify.vue'), meta: { title: 'Verify your email' } },
  { path: '/signin/confirm', name: 'signin-confirm', component: () => import('./views/SignInConfirm.vue'), meta: { title: 'Signing in' } },
  {
    path: '/app',
    component: () => import('./views/participant/Layout.vue'),
    meta: { participant: true },
    children: [
      { path: '', name: 'home', component: () => import('./views/participant/Home.vue'), meta: { title: 'Home' } },
      { path: 'welcome', name: 'welcome', component: () => import('./views/participant/Welcome.vue'), meta: { title: 'Welcome' } },
      // Old links from before keys became automatic.
      { path: 'setup', redirect: '/app/welcome' },
      { path: 'unlock', redirect: '/app/reveal' },
      { path: 'reveal', name: 'reveal', component: () => import('./views/participant/Reveal.vue'), meta: { title: 'My recipient' } },
      { path: 'messages', name: 'messages', component: () => import('./views/participant/Messages.vue'), meta: { title: 'Messages' } },
      { path: 'wishlist', name: 'wishlist', component: () => import('./views/participant/Wishlist.vue'), meta: { title: 'My wishlist' } },
      { path: 'settings', name: 'settings', component: () => import('./views/participant/Settings.vue'), meta: { title: 'Settings' } },
    ],
  },
  { path: '/admin/login', name: 'admin-login', component: () => import('./views/admin/Login.vue'), meta: { title: 'Organiser sign in' } },
  {
    path: '/admin/forgot-password',
    name: 'admin-forgot',
    component: () => import('./views/admin/Recover.vue'),
    meta: { title: 'Reset password' },
  },
  {
    path: '/admin/reset-password',
    name: 'admin-reset',
    component: () => import('./views/admin/Recover.vue'),
    meta: { title: 'Reset password' },
  },
  {
    path: '/admin',
    component: () => import('./views/admin/Layout.vue'),
    meta: { admin: true },
    children: [
      { path: '', name: 'admin-home', redirect: { name: 'admin-events' } },
      { path: 'events', name: 'admin-events', component: () => import('./views/admin/Events.vue'), meta: { title: 'Events' } },
      { path: 'events/:id', name: 'admin-dashboard', component: () => import('./views/admin/Dashboard.vue'), meta: { title: 'Dashboard' } },
      {
        path: 'events/:id/participants',
        name: 'admin-participants',
        component: () => import('./views/admin/Participants.vue'),
        meta: { title: 'Participants' },
      },
      { path: 'events/:id/draw', name: 'admin-draw', component: () => import('./views/admin/Draw.vue'), meta: { title: 'Draw' } },
      {
        path: 'events/:id/communications',
        name: 'admin-comms',
        component: () => import('./views/admin/Communications.vue'),
        meta: { title: 'Reminders & emails' },
      },
      {
        path: 'events/:id/settings',
        name: 'admin-settings',
        component: () => import('./views/admin/EventSettings.vue'),
        meta: { title: 'Event settings' },
      },
      { path: 'events/:id/activity', name: 'admin-activity', component: () => import('./views/admin/Activity.vue'), meta: { title: 'Activity' } },
      { path: 'account', name: 'admin-account', component: () => import('./views/admin/Account.vue'), meta: { title: 'Account' } },
    ],
  },
  { path: '/dev/mailbox', name: 'dev-mailbox', component: () => import('./views/DevMailbox.vue'), meta: { title: 'Dev mailbox' } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('./views/NotFound.vue'), meta: { title: 'Not found' } },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});

const SAFE_NEXT = /^\/(app|admin)(\/[A-Za-z0-9/_-]*)?$/;
/** Only allow same-site relative paths after login (prevents open redirects). */
export function safeNext(next, fallback) {
  return typeof next === 'string' && SAFE_NEXT.test(next) ? next : fallback;
}

router.beforeEach(async (to) => {
  if (to.matched.some((r) => r.meta.participant)) {
    if (!vault.me) {
      try {
        await loadMe();
      } catch {
        return { name: 'landing', query: { next: to.fullPath.startsWith('/app') ? to.path : undefined } };
      }
    }
  }
  if (to.matched.some((r) => r.meta.admin)) {
    if (!adminState.admin) {
      try {
        await loadAdmin();
      } catch {
        return { name: 'admin-login', query: { next: to.path } };
      }
    }
  }
  return true;
});

router.afterEach((to) => {
  const t = to.meta.title;
  document.title = t ? `${t} · Thalia Secret Santa` : 'Thalia Secret Santa';
});
