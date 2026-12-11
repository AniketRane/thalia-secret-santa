import { now, iso, asBool } from '../db/index.js';
import { makeSecretBox, timingSafeEqualStr } from '../lib/security.js';
import { forbidden, conflict, badRequest } from '../lib/errors.js';

/**
 * Anonymous message relay.
 *
 * Design (see SECURITY.md for the full threat model):
 *  - Each giver/recipient pair shares a thread created at draw time. The database row for a
 *    thread contains NO participant ids — only HMACs of two bearer tokens (santa side and
 *    recipient side). The tokens, plus the thread's AES key, exist only inside each
 *    participant's encrypted assignment.
 *  - Message bodies are encrypted in the browser with the thread key (end-to-end between the two
 *    participants). The server stores ciphertext and can neither read nor search it.
 *  - To email "you have a new message", the sender's client presents a *capsule*: a blob sealed
 *    by the server at draw time (AES-256-GCM, key derived from APP_KEY) naming the OTHER party.
 *    Capsules are delivered inside the encrypted assignment and are never stored server-side,
 *    so the database (even together with APP_KEY) cannot reconstruct who is paired with whom.
 *    The server learns the target only transiently, while handling the request.
 *  - Notifications are not sent per message: a flag is set and a periodic digest emails everyone
 *    with pending flags in one batch, blunting timing correlation.
 */
export function createRelayService({ db, cfg, hasher, email, jobs, log }) {
  const capsuleBox = makeSecretBox(Buffer.from(cfg.appKey.replace(/^base64:/, ''), 'base64'), 'relay-capsule');
  const hashToken = (t) => hasher(`relay:${t}`);

  function makeCapsule({ threadId, eventId, targetId, targetSide, generation }) {
    return capsuleBox.seal({ t: threadId, e: eventId, p: targetId, s: targetSide, g: generation });
  }

  /** Resolves a thread for the calling participant using their bearer token. */
  async function resolveThread(participant, threadId, token) {
    if (typeof threadId !== 'string' || !/^[0-9a-f]{32}$/.test(threadId)) throw forbidden('Conversation not available.');
    const thread = await db('relay_threads').where({ id: threadId }).first();
    if (!thread || thread.event_id !== participant.event_id) throw forbidden('Conversation not available.');
    const h = hashToken(token);
    let side = null;
    if (timingSafeEqualStr(h, thread.santa_token_hash)) side = 'santa';
    else if (timingSafeEqualStr(h, thread.recipient_token_hash)) side = 'recipient';
    if (!side) throw forbidden('Conversation not available.');
    return { thread, side };
  }

  async function getThread(participant, { threadId, token }) {
    const { thread, side } = await resolveThread(participant, threadId, token);
    const messages = await db('relay_messages')
      .where({ thread_id: thread.id })
      .orderBy('id', 'asc')
      .limit(500)
      .select('id', 'sender_side', 'iv', 'ciphertext', 'created_at', 'read_at');
    return {
      side,
      profile: thread.recipient_profile ? JSON.parse(thread.recipient_profile) : null,
      profileVersion: thread.profile_version,
      messages: messages.map((m) => ({
        id: m.id,
        mine: m.sender_side === side,
        iv: m.iv,
        ciphertext: m.ciphertext,
        sentAt: iso(m.created_at),
        readAt: iso(m.read_at),
      })),
    };
  }

  async function ensureMessagingOpen(participant) {
    const event = await db('events').where({ id: participant.event_id }).first();
    if (!event || event.status !== 'drawn') throw conflict('Messaging is available after the draw and until the event is completed.', 'messaging_closed');
    if (!asBool(event.messaging_enabled)) throw conflict('The organisers have turned messaging off for this event.', 'messaging_disabled');
    return event;
  }

  async function send(participant, { threadId, token, capsule, iv, ciphertext }) {
    await ensureMessagingOpen(participant);
    const { thread, side } = await resolveThread(participant, threadId, token);
    const target = capsuleBox.open(capsule);
    const expectedTargetSide = side === 'santa' ? 'recipient' : 'santa';
    if (
      !target ||
      target.t !== thread.id ||
      target.e !== participant.event_id ||
      target.s !== expectedTargetSide ||
      target.g !== thread.draw_generation
    ) {
      throw forbidden('Conversation not available.');
    }
    const ts = now();
    const [row] = await db('relay_messages').insert(
      { thread_id: thread.id, sender_side: side, iv, ciphertext, created_at: ts },
      ['id'],
    );
    const id = typeof row === 'object' ? row.id : row;
    // Flag the other party for the next batched digest (no message id, no thread id).
    const flag = expectedTargetSide === 'recipient' ? 'notify_from_santa' : 'notify_from_recipient';
    await db('participants')
      .where({ id: target.p, event_id: participant.event_id, status: 'active' })
      .update({ [flag]: true });
    return { id, sentAt: iso(ts) };
  }

  async function markRead(participant, { threadId, token, upToId }) {
    const { thread, side } = await resolveThread(participant, threadId, token);
    await db('relay_messages')
      .where({ thread_id: thread.id })
      .andWhereNot({ sender_side: side })
      .andWhere('id', '<=', upToId)
      .whereNull('read_at')
      .update({ read_at: now() });
    return { ok: true };
  }

  async function setProfile(participant, { threadId, token, profile }) {
    const event = await db('events').where({ id: participant.event_id }).first();
    if (!asBool(event?.wishlist_enabled)) throw conflict('Gift preferences are turned off for this event.', 'wishlist_disabled');
    const { thread, side } = await resolveThread(participant, threadId, token);
    if (side !== 'recipient') throw forbidden('Only the recipient can publish their gift preferences.');
    await db('relay_threads')
      .where({ id: thread.id })
      .update({ recipient_profile: JSON.stringify(profile), profile_version: Number(thread.profile_version) + 1 });
    return { ok: true };
  }

  const REPORT_REASONS = new Set(['harassment', 'inappropriate', 'spam', 'other']);

  async function report(participant, { threadId, token, messageId, reason }) {
    if (!REPORT_REASONS.has(reason)) throw badRequest('Choose a reason for the report.');
    const { thread, side } = await resolveThread(participant, threadId, token);
    const msg = await db('relay_messages').where({ id: messageId, thread_id: thread.id }).first();
    if (!msg || msg.sender_side === side) throw badRequest('You can only report messages sent to you.');
    await db('relay_reports').insert({ event_id: participant.event_id, message_id: msg.id, reason, created_at: now() });
    return { ok: true };
  }

  /**
   * Periodic digest: one email per participant per flag, queued in a batch. Flags are cleared
   * with a compare-and-swap so concurrent workers never double-send; the email idempotency key
   * includes the batch window so a retried job cannot send twice either.
   */
  async function dispatchDigest({ at = Date.now() } = {}) {
    // At most one email per participant per notification type per window. A flag raised after
    // this window's email was queued stays set and is delivered in the next window.
    const windowId = Math.floor(at / (cfg.messaging.notifyIntervalMinutes * 60_000));
    const rows = await db('participants as p')
      .join('events as e', 'e.id', 'p.event_id')
      .where('p.status', 'active')
      .andWhere((b) => b.where('p.notify_from_santa', true).orWhere('p.notify_from_recipient', true))
      .select('p.id', 'p.email', 'p.event_id', 'p.notify_from_santa', 'p.notify_from_recipient', 'p.message_notifications');
    let queued = 0;
    for (const p of rows) {
      for (const [flag, template] of [
        ['notify_from_santa', 'new_message'],
        ['notify_from_recipient', 'new_reply'],
      ]) {
        if (!asBool(p[flag])) continue;
        const idempotencyKey = `digest:${template}:${p.id}:${windowId}`;
        if (await db('email_notifications').where({ idempotency_key: idempotencyKey }).first('id')) continue;
        const cleared = await db('participants').where({ id: p.id, [flag]: true }).update({ [flag]: false });
        if (!cleared || !asBool(p.message_notifications)) continue;
        const res = await email.queue({ template, to: p.email, eventId: p.event_id, participantId: p.id, idempotencyKey });
        if (!res.duplicate) queued++;
      }
    }
    return { queued };
  }

  if (jobs) jobs.every(cfg.messaging.notifyIntervalMinutes * 60_000, 'relay-digest', dispatchDigest);

  return { makeCapsule, hashToken, getThread, send, markRead, setProfile, report, dispatchDigest, openCapsuleForTests: capsuleBox.open };
}
