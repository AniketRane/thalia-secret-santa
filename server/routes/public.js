import { now } from '../db/index.js';
import { S, normalizeEmail } from '../lib/validation.js';
import { badRequest, unauthorized, tooMany } from '../lib/errors.js';
import { randomToken } from '../lib/security.js';

export default async function publicRoutes(app) {
  const { db, cfg, hasher, email } = app;

  /* ------------------------------------------------------------------------ health */

  app.get('/api/health', async () => ({ status: 'ok' }));

  app.get('/api/health/ready', async (request, reply) => {
    try {
      await db.raw('select 1');
      return { status: 'ok', database: 'ok', mail: cfg.email.driver };
    } catch {
      reply.code(503);
      return { status: 'degraded', database: 'unavailable' };
    }
  });

  /* ------------------------------------------------------------------------ config */

  app.get('/api/config', async (request, reply) => {
    const csrfToken = app.sessions.ensureCsrfCookie(request, reply);
    reply.header('Cache-Control', 'no-store');
    return {
      appName: cfg.appName,
      organisationName: cfg.organisationName,
      tagline: 'A little mystery. A lot of Christmas cheer.',
      csrfToken,
      devMailbox: !cfg.isProd && cfg.email.driver === 'log',
      maxMessageChars: cfg.messaging.maxMessageChars,
    };
  });

  /* ------------------------------------------------------- participant: invitations */

  const ipKey = (request) => request.ip;

  app.post(
    '/api/auth/invite/verify',
    {
      schema: { body: S.obj({ token: S.str(100, { minLength: 20 }) }, ['token']) },
      config: { rateLimit: { max: 20, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const tokenRow = await db('verification_tokens')
        .where({ token_hash: hasher(request.body.token), purpose: 'invite' })
        .first();
      const invalid = () =>
        badRequest('This invitation link is invalid, already used or expired. You can request a sign-in code instead.');
      if (!tokenRow || tokenRow.used_at || Number(tokenRow.expires_at) < now()) throw invalid();
      const participant = await db('participants').where({ id: tokenRow.participant_id }).first();
      if (!participant || participant.status !== 'active' || participant.email !== tokenRow.email) throw invalid();
      const event = await db('events').where({ id: participant.event_id }).first();
      if (!event || event.status === 'draft') throw invalid();

      // Single use: compare-and-swap on used_at.
      const consumed = await db('verification_tokens').where({ id: tokenRow.id }).whereNull('used_at').update({ used_at: now() });
      if (!consumed) throw invalid();
      await db('verification_tokens')
        .where({ participant_id: participant.id, purpose: 'invite' })
        .whereNull('used_at')
        .update({ used_at: now() });

      const firstTime = !participant.verified_at;
      if (firstTime) {
        await db('participants').where({ id: participant.id }).update({ verified_at: now(), updated_at: now() });
        await email.queue({
          template: 'verified',
          to: participant.email,
          eventId: event.id,
          participantId: participant.id,
          idempotencyKey: `verified:${participant.id}`,
        });
      }
      // Create the participant's key right away, so nobody needs a separate setup step.
      await app.keys.ensureKey({ ...participant, verified_at: participant.verified_at || now() }, event);
      await app.sessions.create(reply, { kind: 'participant', participantEmail: participant.email, participantId: participant.id });
      return { ok: true, firstTime };
    },
  );

  /* ---------------------------------------------------------- participant: sign in */

  app.post(
    '/api/auth/signin/request',
    {
      schema: { body: S.obj({ email: S.str(254) }, ['email']) },
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          keyGenerator: (r) => `${r.ip}|${String(r.body?.email || '').trim().toLowerCase()}`,
        },
      },
    },
    async (request) => {
      const addr = normalizeEmail(request.body.email);
      if (!addr) throw badRequest('Please enter a valid email address.');
      // Always the same response, so the endpoint cannot be used to discover who is invited.
      const generic = { ok: true, message: 'If that address is invited, a sign-in code is on its way.' };
      const invited = await db('participants as p')
        .join('events as e', 'e.id', 'p.event_id')
        .where({ 'p.email': addr, 'p.status': 'active' })
        .whereNot('e.status', 'draft')
        .first('p.id', 'p.event_id');
      if (!invited) return generic;
      const recent = await db('verification_tokens')
        .where({ email: addr, purpose: 'signin' })
        .andWhere('created_at', '>', now() - 60_000)
        .first('id');
      const recentQueued = await db('email_notifications')
        .where({ to_email: addr, template: 'signin' })
        .whereIn('status', ['queued', 'sending'])
        .first('id');
      if (recent || recentQueued) return generic;
      await email.queue({
        template: 'signin',
        to: addr,
        eventId: invited.event_id,
        idempotencyKey: `signin:${addr}:${randomToken(9)}`,
      });
      return generic;
    },
  );

  app.post(
    '/api/auth/signin/verify',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: { email: S.str(254), code: S.str(16), token: S.str(100) },
        },
      },
      config: { rateLimit: { max: 10, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const { token, code } = request.body;
      let row = null;
      if (token) {
        row = await db('verification_tokens').where({ token_hash: hasher(token), purpose: 'signin' }).first();
        if (!row || row.used_at || Number(row.expires_at) < now()) {
          throw badRequest('This sign-in link is invalid or has expired. Please request a new code.');
        }
      } else {
        const addr = normalizeEmail(request.body.email);
        const digits = String(code || '').replace(/\D/g, '');
        if (!addr || digits.length !== 8) throw badRequest('Enter your email and the 8-digit code from your email.');
        const active = await db('verification_tokens')
          .where({ email: addr, purpose: 'signin' })
          .whereNull('used_at')
          .andWhere('expires_at', '>', now());
        if (!active.length) throw badRequest('That code has expired. Please request a new one.');
        const want = hasher(`${addr}:${digits}`);
        row = active.find((t) => t.code_hash === want && t.attempts < cfg.tokens.maxCodeAttempts) ?? null;
        if (!row) {
          // Count the failure against every live code for this address; burn codes that hit the limit.
          for (const t of active) {
            const attempts = t.attempts + 1;
            await db('verification_tokens')
              .where({ id: t.id })
              .update({ attempts, ...(attempts >= cfg.tokens.maxCodeAttempts ? { used_at: now() } : {}) });
          }
          const exhausted = active.every((t) => t.attempts + 1 >= cfg.tokens.maxCodeAttempts);
          if (exhausted) throw tooMany('Too many incorrect codes. Please request a new sign-in code.');
          throw badRequest('That code is not correct. Please check your email and try again.');
        }
      }
      const consumed = await db('verification_tokens').where({ id: row.id }).whereNull('used_at').update({ used_at: now() });
      if (!consumed) throw badRequest('This sign-in code was already used. Please request a new one.');
      await db('verification_tokens').where({ email: row.email, purpose: 'signin' }).whereNull('used_at').update({ used_at: now() });

      const records = await participantRecords(row.email);
      if (!records.length) throw unauthorized('This email address is not invited to an open Secret Santa event.');
      // Proving control of the address verifies every invitation sent to it.
      const unverified = records.filter((r) => !r.verified_at).map((r) => r.id);
      if (unverified.length) await db('participants').whereIn('id', unverified).update({ verified_at: now(), updated_at: now() });

      const current = pickDefault(records);
      await app.sessions.create(reply, { kind: 'participant', participantEmail: row.email, participantId: current.id });
      return { ok: true };
    },
  );

  async function participantRecords(addr) {
    return db('participants as p')
      .join('events as e', 'e.id', 'p.event_id')
      .where({ 'p.email': addr, 'p.status': 'active' })
      .whereNot('e.status', 'draft')
      .orderBy('e.id', 'desc')
      .select('p.id', 'p.verified_at', 'e.id as event_id', 'e.title', 'e.status');
  }

  function pickDefault(records) {
    return records.find((r) => r.status === 'drawn') ?? records.find((r) => r.status === 'open') ?? records[0];
  }

  app.post('/api/auth/logout', async (request, reply) => {
    await app.sessions.destroy(request, reply, 'participant');
    return { ok: true };
  });

  /** Lets a person who is invited to several events switch between them. */
  app.get('/api/me/events', async (request) => {
    const session = await app.sessions.load(request, 'participant');
    if (!session) throw unauthorized();
    const records = await participantRecords(session.participant_email);
    return {
      currentParticipantId: session.participant_id,
      events: records.map((r) => ({ participantId: r.id, eventId: r.event_id, title: r.title, status: r.status })),
    };
  });

  app.post('/api/me/select-event', { schema: { body: S.obj({ participantId: S.int({ minimum: 1 }) }, ['participantId']) } }, async (request) => {
    const session = await app.sessions.load(request, 'participant');
    if (!session) throw unauthorized();
    const records = await participantRecords(session.participant_email);
    const target = records.find((r) => r.id === request.body.participantId);
    if (!target) throw badRequest('Event not available.');
    await db('sessions').where({ id: session.id }).update({ participant_id: target.id });
    return { ok: true };
  });
}
