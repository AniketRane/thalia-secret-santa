/**
 * Participant state and all client-side cryptography.
 *
 * Everything confidential — the assignment, thread keys, messages and the wishlist — is
 * decrypted here, in the browser, and kept only in memory. Nothing decrypted is ever sent to
 * analytics or error tracking (there is none), stored in localStorage, or logged.
 */
import { reactive } from 'vue';
import { get, post, put } from './api.js';
import {
  unwrapPrivateKey,
  openSealed,
  sealToPublicKey,
  unpadJson,
  padJson,
  contexts,
  importThreadKey,
  encryptWithKey,
  decryptWithKey,
} from '@shared/crypto.js';

export const vault = reactive({
  me: null,
  assignment: null, // decrypted payload (memory only)
  unlocked: false,
  unread: { giving: 0, receiving: 0 }, // unread anonymous messages per conversation
});

export async function loadMe() {
  vault.me = await get('/api/me');
  return vault.me;
}

// The unwrapped private key: non-extractable, kept in memory for this tab only.
let cachedKey = null;

export function resetVault() {
  vault.me = null;
  vault.assignment = null;
  vault.unlocked = false;
  vault.unread = { giving: 0, receiving: 0 };
  cachedKey = null;
}

const pid = () => vault.me.participant.id;
const NOT_READY = 'Your account isn’t fully set up for this event. Please contact the organisers.';

/**
 * Opens the participant's private key with the secret their signed-in session received from
 * /api/me. Works on any browser — there is no recovery code and nothing is stored on the device.
 */
export async function privateKey() {
  const k = vault.me?.key;
  if (!k?.wrapSecret) return null;
  if (cachedKey?.keyId !== k.keyId) {
    cachedKey = { keyId: k.keyId, key: await unwrapPrivateKey(k.wrappedPrivateKey, k.wrapSecret, contexts.privateKey(pid())) };
  }
  vault.unlocked = true;
  return cachedKey.key;
}

/* --------------------------------------------------------------------- assignment */

export async function decryptAssignment() {
  if (vault.assignment) return vault.assignment;
  const key = await privateKey();
  if (!key) throw Object.assign(new Error(NOT_READY), { code: 'locked' });
  const res = await get('/api/me/assignment');
  const bytes = await openSealed(key, res.envelope, contexts.assignment(res.eventId, res.participantId, res.generation));
  const payload = unpadJson(bytes);
  bytes.fill(0);
  if (payload.participantId !== pid() || payload.eventId !== vault.me.event.id || payload.generation !== res.generation) {
    throw new Error('This assignment does not belong to you.');
  }
  vault.assignment = payload;
  // Share my (pre-draw) wishlist with my Secret Santa as soon as I have the thread key.
  syncProfileIfNeeded().catch(() => {});
  return payload;
}

export async function markRevealed() {
  await post('/api/me/assignment/revealed');
  if (vault.me) vault.me.participant.hasRevealed = true;
}

/* ------------------------------------------------------------------------- relay */

const SIDE = { giving: 'santa', receiving: 'recipient' };

function threadOf(role) {
  const t = vault.assignment?.[role];
  if (!t) throw new Error('No conversation available.');
  return t;
}

export async function fetchThread(role) {
  const t = threadOf(role);
  const res = await post('/api/relay/thread', { threadId: t.threadId, token: t.token });
  const key = await importThreadKey(t.key);
  const mySide = res.side;
  const otherSide = mySide === 'santa' ? 'recipient' : 'santa';
  const messages = [];
  for (const m of res.messages) {
    try {
      const pt = unpadJson(
        await decryptWithKey(key, { iv: m.iv, ct: m.ciphertext }, contexts.message(t.threadId, m.mine ? mySide : otherSide)),
      );
      messages.push({ id: m.id, mine: m.mine, text: String(pt.text ?? ''), sentAt: m.sentAt, readAt: m.readAt });
    } catch {
      messages.push({ id: m.id, mine: m.mine, text: null, sentAt: m.sentAt, readAt: m.readAt, broken: true });
    }
  }
  let profile = null;
  if (res.profile) {
    try {
      profile = unpadJson(await decryptWithKey(key, res.profile, contexts.profile(t.threadId)));
    } catch {
      profile = null;
    }
  }
  return { side: mySide, messages, profile, hasProfile: Boolean(res.profile) };
}

export async function sendMessage(role, text) {
  const t = threadOf(role);
  const key = await importThreadKey(t.key);
  const enc = await encryptWithKey(key, padJson({ text, sentAt: new Date().toISOString() }, 64), contexts.message(t.threadId, SIDE[role]));
  return post('/api/relay/send', { threadId: t.threadId, token: t.token, capsule: t.capsule, iv: enc.iv, ciphertext: enc.ct });
}

export async function markRead(role, upToId) {
  const t = threadOf(role);
  return post('/api/relay/read', { threadId: t.threadId, token: t.token, upToId });
}

export async function reportMessage(role, messageId, reason) {
  const t = threadOf(role);
  return post('/api/relay/report', { threadId: t.threadId, token: t.token, messageId, reason });
}

/* ---------------------------------------------------------------------- wishlist */

export const EMPTY_WISHLIST = { interests: '', wishes: '', avoid: '', sizes: '', note: '' };

export async function loadWishlist() {
  const res = await get('/api/me/wishlist');
  if (!res.sealed) return { ...EMPTY_WISHLIST };
  const key = await privateKey();
  if (!key) throw Object.assign(new Error(NOT_READY), { code: 'locked' });
  return { ...EMPTY_WISHLIST, ...unpadJson(await openSealed(key, res.sealed, contexts.wishlistSelf(pid()))) };
}

async function publishProfile(data) {
  const t = threadOf('receiving');
  const key = await importThreadKey(t.key);
  const profile = await encryptWithKey(key, padJson(data, 512), contexts.profile(t.threadId));
  await post('/api/relay/profile', { threadId: t.threadId, token: t.token, profile });
}

export async function saveWishlist(data) {
  // 1) A copy sealed to my own public key, so I can edit it later (server can't read it).
  const sealed = await sealToPublicKey(vault.me.key.publicKey, padJson(data, 512), contexts.wishlistSelf(pid()));
  await put('/api/me/wishlist', { sealed });
  // 2) After the draw: share it, encrypted with our thread key, with my Secret Santa.
  if (vault.me.assignmentAvailable && vault.me.event.status === 'drawn') {
    await decryptAssignment();
    await publishProfile(data);
  }
}

/** After the draw, make sure my Secret Santa can see my preferences (if I wrote any). */
export async function syncProfileIfNeeded() {
  if (!vault.me?.event.wishlistEnabled || vault.me.event.status !== 'drawn' || !vault.assignment) return;
  const thread = await fetchThread('receiving');
  if (thread.hasProfile) return;
  const data = await loadWishlist();
  const hasContent = Object.values(data).some((v) => String(v || '').trim());
  if (hasContent) await publishProfile(data);
}

export async function unreadCount(role) {
  const thread = await fetchThread(role);
  return thread.messages.filter((m) => !m.mine && !m.readAt).length;
}

/** True when this participant can have anonymous conversations right now. */
export function messagingActive() {
  const m = vault.me;
  return Boolean(m?.assignmentAvailable && m.event.messagingEnabled && m.event.status === 'drawn');
}

let refreshing = null;
/** Re-counts unread messages in both conversations (shared by the nav badge, banner and pages). */
export function refreshUnread() {
  if (!messagingActive()) return Promise.resolve(vault.unread);
  refreshing ??= (async () => {
    try {
      await decryptAssignment();
      const [giving, receiving] = await Promise.all([unreadCount('giving'), unreadCount('receiving')]);
      vault.unread = { giving, receiving };
    } catch {
      /* keep the last known counts */
    } finally {
      refreshing = null;
    }
    return vault.unread;
  })();
  return refreshing;
}
