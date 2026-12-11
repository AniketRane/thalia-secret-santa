/**
 * Participant keys — created automatically, unlocked with the participant's sign-in.
 *
 * Each participant has an ECDH P-256 key pair. Their assignment is sealed to the public key at
 * draw time. The private key is stored in the database only in wrapped (encrypted) form, under a
 * per-participant 256-bit secret:
 *
 *     secret = HMAC-SHA-256( HKDF(APP_KEY, "participant-key-wrap"), "participant:<id>" )
 *
 * The secret is never stored. It is released only to that participant's signed-in session
 * (GET /api/me), and the browser unwraps the key and decrypts the assignment locally.
 *
 * Consequences (documented in SECURITY.md):
 *   + no recovery codes, works on any browser/device after email sign-in;
 *   + a database dump/backup alone cannot reveal assignments (APP_KEY lives in the environment);
 *   - anyone holding BOTH the database and APP_KEY (i.e. a server operator) could unwrap keys;
 *   - rotating APP_KEY during an event makes existing keys unopenable.
 */
import crypto from 'node:crypto';
import { appKeyBytes } from '../config.js';
import { now } from '../db/index.js';
import { isUniqueViolation } from './jobs.js';
import {
  generateParticipantKeyPair,
  exportPublicKey,
  publicKeyId,
  wrapPrivateKeyWithSecret,
  contexts,
  SUITE,
} from '../../shared/crypto.js';

export function makeKeyService({ db, cfg }) {
  const root = Buffer.from(crypto.hkdfSync('sha256', appKeyBytes(cfg), Buffer.alloc(0), 'thalia-ss/participant-key-wrap/v1', 32));

  /** The per-participant wrapping secret (base64url). Never persist or log this. */
  function wrapSecret(participantId) {
    return crypto.createHmac('sha256', root).update(`participant:${Number(participantId)}`).digest('base64url');
  }

  function activeKey(participantId, trx = db) {
    return trx('participant_keys').where({ participant_id: participantId }).whereNull('revoked_at').orderBy('key_version', 'desc').first();
  }

  /**
   * Makes sure a participant has a key. Normally that happens when they verify their email; the
   * draw also creates keys for everyone who hasn't verified yet (`requireVerified: false`), so
   * nobody has to log in before the draw. Keys can only be created before the draw: afterwards a
   * new key could not open the assignment anyway. Safe to call concurrently
   * (UNIQUE(participant_id, key_version) means only one insert wins).
   */
  async function ensureKey(participant, event, { requireVerified = true } = {}) {
    if (!participant || participant.status !== 'active') return null;
    if (requireVerified && !participant.verified_at) return null;
    const existing = await activeKey(participant.id);
    if (existing) return existing;
    if (!event || !['draft', 'open'].includes(event.status)) return null;

    const pair = await generateParticipantKeyPair();
    const publicKey = await exportPublicKey(pair.publicKey);
    const wrapped = await wrapPrivateKeyWithSecret(pair.privateKey, wrapSecret(participant.id), contexts.privateKey(participant.id));
    const keyId = await publicKeyId(publicKey);
    try {
      await db.transaction(async (trx) => {
        const latest = await trx('participant_keys').where({ participant_id: participant.id }).max({ v: 'key_version' }).first();
        await trx('participant_keys').insert({
          participant_id: participant.id,
          key_version: Number(latest?.v ?? 0) + 1,
          key_id: keyId,
          algorithm: SUITE,
          public_key: publicKey,
          wrapped_private_key: JSON.stringify(wrapped),
          created_at: now(),
        });
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err; // a concurrent request created it first
    }
    return activeKey(participant.id);
  }

  /** Creates keys for every active participant of an event who doesn't have one yet. */
  async function ensureKeysForEvent(event) {
    const missing = await db('participants as p')
      .leftJoin('participant_keys as k', function joinKey() {
        this.on('k.participant_id', '=', 'p.id').andOnNull('k.revoked_at');
      })
      .where({ 'p.event_id': event.id, 'p.status': 'active' })
      .whereNull('k.id')
      .select('p.*');
    for (const p of missing) await ensureKey(p, event, { requireVerified: false });
    return missing.length;
  }

  return { wrapSecret, activeKey, ensureKey, ensureKeysForEvent };
}
