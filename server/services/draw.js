import crypto from 'node:crypto';
import { now, iso } from '../db/index.js';
import { conflict, badRequest } from '../lib/errors.js';
import { randomToken } from '../lib/security.js';
import { sealToPublicKey, padJson, utf8Encode, generateThreadKeyB64u, contexts } from '../../shared/crypto.js';

/**
 * Uniformly random derangement of 0..n-1 (perm[i] !== i for all i), using a CSPRNG.
 * Rejection sampling over Fisher–Yates shuffles: unbiased over all derangements, and the
 * expected number of attempts is ~e (2.718), independent of n.
 */
export function secureDerangement(n) {
  if (!Number.isInteger(n) || n < 2) throw new Error('A derangement needs at least 2 elements');
  for (let attempt = 0; attempt < 10_000; attempt++) {
    const perm = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    if (perm.every((v, i) => v !== i)) return perm;
  }
  throw new Error('Failed to generate derangement');
}

function secureShuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const STALE_DRAW_MS = 5 * 60_000;

/** Participants that will be included in a draw: active, verified, with a current public key. */
/**
 * Everyone on the event's participant list (not removed) is in the draw, whether or not they
 * have verified their email or signed in yet. They can sign in later to see their recipient.
 */
export async function eligibleParticipants(db, eventId) {
  return db('participants').where({ event_id: eventId, status: 'active' }).orderBy('id', 'asc').select('id', 'name');
}

async function participantsWithKeys(db, eventId) {
  return db('participants as p')
    .join('participant_keys as k', function joinKey() {
      this.on('k.participant_id', '=', 'p.id').andOnNull('k.revoked_at');
    })
    .where('p.event_id', eventId)
    .andWhere('p.status', 'active')
    .orderBy('p.id', 'asc')
    .select('p.id', 'p.name', 'k.public_key', 'k.key_id');
}

/**
 * Runs the draw.
 *
 * Guarantees:
 *  - Atomic + idempotent: a compare-and-swap on `events.draw_state` admits exactly one draw;
 *    all ciphertexts and threads are written in ONE transaction together with the status change.
 *  - No plaintext mapping is ever persisted, logged, queued or returned. The permutation lives
 *    only in local variables of this function and is overwritten before returning.
 *  - The return value contains aggregate information only.
 *
 * Residual trust: this code runs on the application server, so whoever controls the server
 * runtime at draw time could in principle observe the mapping. See SECURITY.md.
 */
export async function runDraw({ db, cfg, eventId, relay, keys }) {
  const lock = randomToken(24);
  const ts = now();

  const event = await db('events').where({ id: eventId }).first();
  if (!event) throw badRequest('Event not found.');
  if (event.status === 'drawn' || event.status === 'completed' || event.draw_state === 'complete') {
    throw conflict('The draw has already been made for this event. Assignments cannot change.', 'already_drawn');
  }
  if (event.status !== 'open') throw conflict('Open the event before running the draw.', 'event_not_open');
  if (event.draw_opens_at && ts < Number(event.draw_opens_at)) {
    throw conflict(`The draw opens on ${iso(event.draw_opens_at)}.`, 'draw_not_open_yet');
  }

  // Compare-and-swap: only one request can move draw_state none -> in_progress.
  const claimed = await db('events')
    .where({ id: eventId, status: 'open' })
    .andWhere((b) =>
      b.where('draw_state', 'none').orWhere((s) => s.where('draw_state', 'in_progress').andWhere('draw_started_at', '<', ts - STALE_DRAW_MS)),
    )
    .update({ draw_state: 'in_progress', draw_lock: lock, draw_started_at: ts, updated_at: ts });
  if (!claimed) throw conflict('A draw is already in progress or has completed.', 'draw_in_progress');

  let perm = null;
  let payloads = null;
  let threads = null;
  try {
    // People who haven't signed in yet get their key now, so they're included too.
    await keys.ensureKeysForEvent(event);
    const people = await participantsWithKeys(db, eventId);
    const n = people.length;
    if (n < 2) throw conflict('The event needs at least two participants to run the draw.', 'not_enough_participants');

    const generation = Number(event.draw_generation) + 1;
    perm = secureDerangement(n); // perm[giverIndex] = recipientIndex

    // One relay thread per pair. Thread i connects giver i (santa side) with recipient perm[i].
    threads = people.map(() => ({
      id: crypto.randomBytes(16).toString('hex'),
      key: generateThreadKeyB64u(),
      santaToken: randomToken(),
      recipientToken: randomToken(),
    }));
    const inverse = new Array(n);
    perm.forEach((r, g) => {
      inverse[r] = g;
    });

    payloads = await Promise.all(
      people.map(async (me, i) => {
        const giving = threads[i];
        const receiving = threads[inverse[i]];
        const recipient = people[perm[i]];
        const plaintext = {
          v: 1,
          eventId,
          participantId: me.id,
          generation,
          recipient: { name: recipient.name },
          giving: {
            threadId: giving.id,
            key: giving.key,
            token: giving.santaToken,
            capsule: relay.makeCapsule({ threadId: giving.id, eventId, targetId: recipient.id, targetSide: 'recipient', generation }),
          },
          receiving: {
            threadId: receiving.id,
            key: receiving.key,
            token: receiving.recipientToken,
            capsule: relay.makeCapsule({ threadId: receiving.id, eventId, targetId: people[inverse[i]].id, targetSide: 'santa', generation }),
          },
        };
        const bytes = padJson(plaintext, 2048);
        const envelope = await sealToPublicKey(me.public_key, bytes, contexts.assignment(eventId, me.id, generation));
        bytes.fill(0);
        return { participant_id: me.id, key_id: me.key_id, envelope: JSON.stringify(envelope) };
      }),
    );

    const threadRows = secureShuffle(
      threads.map((t) => ({
        id: t.id,
        event_id: eventId,
        draw_generation: generation,
        santa_token_hash: relay.hashToken(t.santaToken),
        recipient_token_hash: relay.hashToken(t.recipientToken),
        profile_version: 0,
        created_at: ts,
      })),
    );

    await db.transaction(async (trx) => {
      const ok = await trx('events')
        .where({ id: eventId, draw_lock: lock, draw_state: 'in_progress' })
        .update({
          status: 'drawn',
          draw_state: 'complete',
          draw_lock: null,
          draw_generation: generation,
          drawn_at: ts,
          drawn_participant_count: n,
          updated_at: now(),
        });
      if (!ok) throw conflict('The draw lock was lost; no changes were made.', 'draw_lock_lost');
      for (const p of payloads) {
        await trx('encrypted_assignments').insert({ event_id: eventId, draw_generation: generation, created_at: ts, ...p });
      }
      for (const t of threadRows) await trx('relay_threads').insert(t);
      await trx('participants').whereIn('id', people.map((p) => p.id)).update({ included_in_draw: true, updated_at: now() });
      await trx('participants')
        .where({ event_id: eventId })
        .whereNotIn('id', people.map((p) => p.id))
        .update({ included_in_draw: false, updated_at: now() });
    });

    return { participantCount: n, generation, drawnAt: iso(ts) };
  } catch (err) {
    await db('events')
      .where({ id: eventId, draw_lock: lock, draw_state: 'in_progress' })
      .update({ draw_state: 'none', draw_lock: null, draw_started_at: null, updated_at: now() })
      .catch(() => {});
    if (err?.expose) throw err;
    // Never propagate internal error details that might include data from this function.
    const safe = conflict('The draw could not be completed. No assignments were saved; please try again.', 'draw_failed');
    safe.cause = { code: err?.code, name: err?.name };
    throw safe;
  } finally {
    // Best-effort scrubbing of transient secrets. (JS strings are immutable and garbage collected;
    // see SECURITY.md for what this can and cannot guarantee.)
    if (perm) perm.fill(-1);
    if (threads) for (const t of threads) Object.keys(t).forEach((k) => (t[k] = null));
    if (payloads) payloads.length = 0;
    perm = null;
    threads = null;
    payloads = null;
  }
}

/**
 * Resets a draw. Only allowed while NOBODY has revealed their assignment, so no-one can
 * learn two different assignments. Deletes all ciphertexts and relay threads/messages.
 */
export async function resetDraw({ db, eventId }) {
  return db.transaction(async (trx) => {
    const event = await trx('events').where({ id: eventId }).first();
    if (!event || event.status !== 'drawn') throw conflict('Only a drawn event that is not yet completed can be reset.', 'not_drawn');
    const revealed = await trx('participants').where({ event_id: eventId, has_revealed: true }).count({ c: '*' }).first();
    if (Number(revealed.c) > 0) {
      throw conflict(
        'The draw cannot be reset because at least one participant has already revealed their recipient.',
        'already_revealed',
      );
    }
    await trx('encrypted_assignments').where({ event_id: eventId }).delete();
    const threadIds = trx('relay_threads').where({ event_id: eventId }).select('id');
    await trx('relay_reports').where({ event_id: eventId }).delete();
    await trx('relay_messages').whereIn('thread_id', threadIds).delete();
    await trx('relay_threads').where({ event_id: eventId }).delete();
    await trx('participants')
      .where({ event_id: eventId })
      .update({ included_in_draw: false, notify_from_santa: false, notify_from_recipient: false, updated_at: now() });
    const ok = await trx('events')
      .where({ id: eventId, status: 'drawn' })
      .update({
        status: 'open',
        draw_state: 'none',
        draw_lock: null,
        drawn_at: null,
        drawn_participant_count: null,
        draw_ready_notified_at: null,
        updated_at: now(),
      });
    if (!ok) throw conflict('The event changed while resetting; please retry.');
    return { generation: event.draw_generation };
  });
}
