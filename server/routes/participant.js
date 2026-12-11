import { now, iso, asBool } from '../db/index.js';
import { S } from '../lib/validation.js';
import { conflict } from '../lib/errors.js';
import { SUITE } from '../../shared/crypto.js';

export const envelopeSchema = (maxCt = 12_000) =>
  S.obj(
    {
      v: S.int({ minimum: 1, maximum: 1 }),
      suite: { type: 'string', const: SUITE },
      kid: S.str(32, { pattern: '^[0-9a-f]{32}$' }),
      epk: S.b64u(200),
      salt: S.b64u(64),
      iv: S.b64u(24),
      ct: S.b64u(maxCt),
    },
    ['v', 'suite', 'kid', 'epk', 'salt', 'iv', 'ct'],
  );

const symSchema = (maxCt) => S.obj({ iv: S.b64u(24), ct: S.b64u(maxCt) }, ['iv', 'ct']);
const threadRef = { threadId: S.str(32, { pattern: '^[0-9a-f]{32}$' }), token: S.b64u(64) };

export function publicEventView(e) {
  return {
    id: e.id,
    title: e.title,
    organisationName: e.organisation_name,
    description: e.description,
    status: e.status,
    drawOpensAt: iso(e.draw_opens_at),
    drawClosesAt: iso(e.draw_closes_at),
    exchangeAt: iso(e.exchange_at),
    budget: { min: e.budget_min, max: e.budget_max, currency: e.currency },
    guidelines: e.guidelines,
    location: e.location,
    messagingEnabled: asBool(e.messaging_enabled),
    wishlistEnabled: asBool(e.wishlist_enabled),
    drawnAt: iso(e.drawn_at),
  };
}

export default async function participantRoutes(app) {
  const { db, relay } = app;
  const auth = { preHandler: app.requireParticipant };
  const bySession = (r) => app.sessions.rateKey(r, 'participant');


  app.get('/api/me', auth, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const p = request.participant;
    const e = request.event;
    // Verified participants get a key automatically (also covers anyone verified before keys
    // were automatic). The wrapping secret goes ONLY to this participant's own session.
    const key = await app.keys.ensureKey(p, e);
    const assignment = await db('encrypted_assignments')
      .where({ participant_id: p.id, draw_generation: e.draw_generation })
      .first('id');
    return {
      participant: {
        id: p.id,
        name: p.name,
        email: p.email,
        hasRevealed: asBool(p.has_revealed),
        includedInDraw: asBool(p.included_in_draw),
        messageNotifications: asBool(p.message_notifications),
      },
      event: publicEventView(e),
      key: key
        ? {
            keyId: key.key_id,
            keyVersion: key.key_version,
            publicKey: key.public_key,
            wrappedPrivateKey: JSON.parse(key.wrapped_private_key),
            wrapSecret: app.keys.wrapSecret(p.id),
            createdAt: iso(key.created_at),
          }
        : null,
      assignmentAvailable: Boolean(assignment) && (e.status === 'drawn' || e.status === 'completed'),
    };
  });

  /** Returns ONLY the caller's own ciphertext. There is no parameter to ask for anyone else's. */
  app.get('/api/me/assignment', { ...auth, schema: { querystring: S.obj({}) } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const p = request.participant;
    const e = request.event;
    if (e.status !== 'drawn' && e.status !== 'completed') {
      throw conflict('The draw has not happened yet.', 'not_drawn');
    }
    if (e.draw_opens_at && Number(e.draw_opens_at) > now()) throw conflict('Reveals open soon.', 'not_open');
    const row = await db('encrypted_assignments').where({ participant_id: p.id, draw_generation: e.draw_generation }).first();
    if (!row) throw conflict('You were not included in this draw. Please contact the organisers.', 'not_included');
    return {
      eventId: e.id,
      participantId: p.id,
      generation: row.draw_generation,
      keyId: row.key_id,
      envelope: JSON.parse(row.envelope),
    };
  });

  app.post('/api/me/assignment/revealed', auth, async (request) => {
    const p = request.participant;
    const row = await db('encrypted_assignments')
      .where({ participant_id: p.id, draw_generation: request.event.draw_generation })
      .first('id');
    if (!row) throw conflict('No assignment to reveal.', 'not_included');
    if (!asBool(p.has_revealed)) await db('participants').where({ id: p.id }).update({ has_revealed: true });
    return { ok: true };
  });

  /* ----------------------------------------------------------- self-sealed wishlist */

  app.get('/api/me/wishlist', auth, async (request) => ({
    sealed: request.participant.wishlist_sealed ? JSON.parse(request.participant.wishlist_sealed) : null,
  }));

  app.put(
    '/api/me/wishlist',
    {
      ...auth,
      schema: { body: S.obj({ sealed: { anyOf: [envelopeSchema(16_000), { type: 'null' }] } }, ['sealed']) },
      config: { rateLimit: { max: 30, timeWindow: '15 minutes', keyGenerator: bySession } },
    },
    async (request) => {
      if (!asBool(request.event.wishlist_enabled)) throw conflict('Gift preferences are turned off for this event.', 'wishlist_disabled');
      if (request.event.status === 'completed') throw conflict('This event has finished.', 'event_completed');
      await db('participants')
        .where({ id: request.participant.id })
        .update({ wishlist_sealed: request.body.sealed ? JSON.stringify(request.body.sealed) : null });
      return { ok: true };
    },
  );

  app.put(
    '/api/me/preferences',
    { ...auth, schema: { body: S.obj({ messageNotifications: S.bool() }, ['messageNotifications']) } },
    async (request) => {
      await db('participants').where({ id: request.participant.id }).update({ message_notifications: request.body.messageNotifications });
      return { ok: true };
    },
  );

  /* -------------------------------------------------------------------------- relay */
  // Thread ids and tokens travel in POST bodies (never URLs) so they cannot end up in access logs.

  app.post(
    '/api/relay/thread',
    {
      ...auth,
      schema: { body: S.obj(threadRef, ['threadId', 'token']) },
      config: { rateLimit: { max: 240, timeWindow: '15 minutes', keyGenerator: bySession } },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return relay.getThread(request.participant, request.body);
    },
  );

  app.post(
    '/api/relay/send',
    {
      ...auth,
      schema: {
        body: S.obj({ ...threadRef, capsule: S.b64u(600), iv: S.b64u(24), ciphertext: S.b64u(8_000) }, [
          'threadId',
          'token',
          'capsule',
          'iv',
          'ciphertext',
        ]),
      },
      config: { rateLimit: { max: 20, timeWindow: '10 minutes', keyGenerator: bySession } },
    },
    async (request) => relay.send(request.participant, request.body),
  );

  app.post(
    '/api/relay/read',
    {
      ...auth,
      schema: { body: S.obj({ ...threadRef, upToId: S.int({ minimum: 1 }) }, ['threadId', 'token', 'upToId']) },
      config: { rateLimit: { max: 120, timeWindow: '15 minutes', keyGenerator: bySession } },
    },
    async (request) => relay.markRead(request.participant, request.body),
  );

  app.post(
    '/api/relay/profile',
    {
      ...auth,
      schema: { body: S.obj({ ...threadRef, profile: symSchema(16_000) }, ['threadId', 'token', 'profile']) },
      config: { rateLimit: { max: 30, timeWindow: '15 minutes', keyGenerator: bySession } },
    },
    async (request) => relay.setProfile(request.participant, request.body),
  );

  app.post(
    '/api/relay/report',
    {
      ...auth,
      schema: {
        body: S.obj({ ...threadRef, messageId: S.int({ minimum: 1 }), reason: S.str(32) }, ['threadId', 'token', 'messageId', 'reason']),
      },
      config: { rateLimit: { max: 10, timeWindow: '1 hour', keyGenerator: bySession } },
    },
    async (request) => relay.report(request.participant, request.body),
  );

}
