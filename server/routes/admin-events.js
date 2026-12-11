import { now, iso, asBool, insertId } from '../db/index.js';
import { S, parseDate, parseId, cleanText, cleanName } from '../lib/validation.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { randomToken } from '../lib/security.js';
import { audit, recentActivity } from '../services/audit.js';
import { eventStats, queueInvitation } from '../services/participants.js';
import { runDraw, resetDraw, eligibleParticipants } from '../services/draw.js';
import { templates, formatDate } from '../services/email/templates.js';

/** Admin event view: settings and aggregate draw status only — never results. */
export function adminEventView(e) {
  return {
    id: e.id,
    title: e.title,
    organisationName: e.organisation_name,
    description: e.description,
    status: e.status,
    drawOpensAt: iso(e.draw_opens_at),
    drawClosesAt: iso(e.draw_closes_at),
    exchangeAt: iso(e.exchange_at),
    budgetMin: e.budget_min,
    budgetMax: e.budget_max,
    currency: e.currency,
    guidelines: e.guidelines,
    location: e.location,
    messagingEnabled: asBool(e.messaging_enabled),
    wishlistEnabled: asBool(e.wishlist_enabled),
    drawState: e.draw_state,
    drawnAt: iso(e.drawn_at),
    drawnParticipantCount: e.drawn_participant_count,
    drawReadyNotifiedAt: iso(e.draw_ready_notified_at),
    openedAt: iso(e.opened_at),
    completedAt: iso(e.completed_at),
    createdAt: iso(e.created_at),
  };
}

const eventBody = {
  title: S.str(120),
  organisationName: S.str(120),
  description: S.nullableStr(2000),
  drawOpensAt: S.nullableStr(40),
  drawClosesAt: S.nullableStr(40),
  exchangeAt: S.nullableStr(40),
  budgetMin: S.nullableInt({ minimum: 0, maximum: 10_000_000 }),
  budgetMax: S.nullableInt({ minimum: 0, maximum: 10_000_000 }),
  currency: S.str(3, { pattern: '^[A-Z]{3}$' }),
  guidelines: S.nullableStr(3000),
  location: S.nullableStr(200),
  messagingEnabled: S.bool(),
  wishlistEnabled: S.bool(),
};

const FIELD_MAP = {
  title: 'title',
  organisationName: 'organisation_name',
  description: 'description',
  drawOpensAt: 'draw_opens_at',
  drawClosesAt: 'draw_closes_at',
  exchangeAt: 'exchange_at',
  budgetMin: 'budget_min',
  budgetMax: 'budget_max',
  currency: 'currency',
  guidelines: 'guidelines',
  location: 'location',
  messagingEnabled: 'messaging_enabled',
  wishlistEnabled: 'wishlist_enabled',
};

function toColumns(body) {
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    const col = FIELD_MAP[k];
    if (!col) continue;
    if (k === 'title' || k === 'organisationName') {
      const name = cleanName(v);
      if (!name) throw badRequest(`${k === 'title' ? 'Event title' : 'Organisation name'} is required.`);
      out[col] = name;
    } else if (k === 'description') out[col] = cleanText(v, 2000);
    else if (k === 'guidelines') out[col] = cleanText(v, 3000);
    else if (k === 'location') out[col] = cleanText(v, 200);
    else if (k.endsWith('At')) out[col] = parseDate(v, k);
    else out[col] = v;
  }
  const min = out.budget_min;
  const max = out.budget_max;
  if (min != null && max != null && min > max) throw badRequest('Minimum budget cannot be above the maximum.');
  return out;
}

const REMINDER_TYPES = {
  not_verified: { template: 'reminder_verify', label: 'Not yet verified' },
  not_ready: { template: 'reminder_setup', label: 'Verified but not finished joining' },
  not_revealed: { template: 'reminder_reveal', label: 'Has not revealed their recipient' },
};

const AUDIENCES = ['all', 'verified', 'not_verified', 'not_revealed'];

export default async function adminEventRoutes(app) {
  const { db, cfg, email } = app;
  const auth = { preHandler: app.requireAdmin };
  const adminRate = (max, timeWindow) => ({ rateLimit: { max, timeWindow, keyGenerator: (r) => app.sessions.rateKey(r, 'admin') } });

  async function loadEvent(id) {
    const e = await db('events').where({ id: parseId(id) }).first();
    if (!e) throw notFound('Event not found.');
    return e;
  }

  /* ------------------------------------------------------------------------- events */

  app.get('/api/admin/events', auth, async () => {
    const rows = await db('events').orderBy('id', 'desc');
    const counts = await db('participants').where({ status: 'active' }).groupBy('event_id').select('event_id').count({ c: '*' });
    const byEvent = Object.fromEntries(counts.map((c) => [c.event_id, Number(c.c)]));
    return { events: rows.map((e) => ({ ...adminEventView(e), participantCount: byEvent[e.id] ?? 0 })) };
  });

  app.post('/api/admin/events', { ...auth, schema: { body: S.obj(eventBody, ['title']) } }, async (request) => {
    const cols = toColumns({ organisationName: cfg.organisationName, ...request.body });
    const ts = now();
    const id = await insertId(db, 'events', { status: 'draft', created_by: request.admin.id, created_at: ts, updated_at: ts, ...cols });
    await audit(db, { adminId: request.admin.id, eventId: id, action: 'event.created' });
    return { event: adminEventView(await db('events').where({ id }).first()) };
  });

  app.get('/api/admin/events/:eventId', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    return { event: adminEventView(e) };
  });

  app.patch('/api/admin/events/:eventId', { ...auth, schema: { params: S.idParams('eventId'), body: S.obj(eventBody) } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    if (e.status === 'completed') throw conflict('This event is completed and can no longer be edited.');
    const cols = toColumns(request.body);
    const merged = { ...e, ...cols };
    if (merged.budget_min != null && merged.budget_max != null && merged.budget_min > merged.budget_max) {
      throw badRequest('Minimum budget cannot be above the maximum.');
    }
    if (Object.keys(cols).length) {
      await db('events').where({ id: e.id }).update({ ...cols, updated_at: now() });
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'event.updated', meta: { fields: Object.keys(request.body) } });
    }
    return { event: adminEventView(await db('events').where({ id: e.id }).first()) };
  });

  app.delete('/api/admin/events/:eventId', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    if (e.status !== 'draft') throw conflict('Only draft events can be deleted.');
    await db('events').where({ id: e.id }).delete();
    await audit(db, { adminId: request.admin.id, action: 'event.deleted', meta: { status: 'draft' } });
    return { ok: true };
  });

  app.post('/api/admin/events/:eventId/open', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    const ok = await db('events').where({ id: e.id, status: 'draft' }).update({ status: 'open', opened_at: now(), updated_at: now() });
    if (!ok) throw conflict('Only draft events can be opened.');
    const people = await db('participants').where({ event_id: e.id, status: 'active', invite_count: 0 });
    for (const p of people) await queueInvitation({ db, email, participant: p, eventId: e.id });
    await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'event.opened', meta: { count: people.length } });
    return { event: adminEventView(await db('events').where({ id: e.id }).first()), invited: people.length };
  });

  app.post('/api/admin/events/:eventId/complete', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    const ok = await db('events').where({ id: e.id, status: 'drawn' }).update({ status: 'completed', completed_at: now(), updated_at: now() });
    if (!ok) throw conflict('Only drawn events can be marked as completed.');
    await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'event.completed' });
    return { event: adminEventView(await db('events').where({ id: e.id }).first()) };
  });

  app.get('/api/admin/events/:eventId/dashboard', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    const providerProblem = await db('email_notifications')
      .where({ visibility: 'operational', last_error_code: 'provider_auth_failed' })
      .andWhere('updated_at', '>', now() - 24 * 3600_000)
      .first('id');
    return {
      event: adminEventView(e),
      stats: await eventStats(db, e),
      activity: await recentActivity(db, e.id),
      mail: { driver: cfg.email.driver, providerAuthProblem: Boolean(providerProblem) },
    };
  });

  app.get('/api/admin/events/:eventId/audit', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    return { activity: await recentActivity(db, e.id, 200) };
  });

  /* --------------------------------------------------------------------------- draw */

  app.get('/api/admin/events/:eventId/draw', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    const stats = await eventStats(db, e);
    const eligible = e.status === 'open' ? (await eligibleParticipants(db, e.id)).length : 0;
    const reasons = [];
    if (e.status === 'draft') reasons.push('Open the event and invite participants first.');
    if (e.status === 'open' && eligible < 2) reasons.push('Add at least two participants.');
    if (e.status === 'open' && e.draw_opens_at && Number(e.draw_opens_at) > now()) {
      reasons.push(`The draw opens on ${formatDate(e.draw_opens_at, cfg.timezone)}.`);
    }
    if (e.draw_state === 'in_progress') reasons.push('A draw is currently in progress.');
    const revealed = await db('participants').where({ event_id: e.id, has_revealed: true }).count({ c: '*' }).first();
    return {
      event: adminEventView(e),
      stats,
      eligibleCount: eligible,
      excludedCount: e.status === 'open' ? stats.invited - eligible : stats.invited - stats.includedInDraw,
      unverifiedCount: stats.invited - stats.verified,
      canDraw: e.status === 'open' && reasons.length === 0,
      reasons,
      canReset: e.status === 'drawn' && Number(revealed.c) === 0,
    };
  });

  app.post(
    '/api/admin/events/:eventId/draw',
    { ...auth, schema: { params: S.idParams('eventId'), body: S.obj({ confirm: S.str(120) }, ['confirm']) }, config: adminRate(10, '10 minutes') },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      if (request.body.confirm.trim() !== e.title.trim()) throw badRequest('Type the event title exactly to confirm the draw.');
      try {
        const result = await runDraw({ db, cfg, eventId: e.id, relay: app.relay, keys: app.keys });
        await audit(db, {
          adminId: request.admin.id,
          eventId: e.id,
          action: 'draw.completed',
          meta: { participantCount: result.participantCount, generation: result.generation },
        });
        // Aggregate only. Nothing about who drew whom is ever returned.
        return { ok: true, participantCount: result.participantCount, drawnAt: result.drawnAt };
      } catch (err) {
        if (err.code !== 'already_drawn' && err.code !== 'draw_in_progress') {
          await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'draw.failed', meta: { reason: err.code } });
        }
        throw err;
      }
    },
  );

  app.post(
    '/api/admin/events/:eventId/draw/reset',
    { ...auth, schema: { params: S.idParams('eventId'), body: S.obj({ confirm: S.str(200) }, ['confirm']) }, config: adminRate(5, '10 minutes') },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      if (request.body.confirm.trim() !== `RESET ${e.title.trim()}`) {
        throw badRequest(`Type "RESET ${e.title}" exactly to confirm.`);
      }
      const included = await db('participants').where({ event_id: e.id, included_in_draw: true, status: 'active' });
      const { generation } = await resetDraw({ db, eventId: e.id });
      for (const p of included) {
        await email.queue({
          template: 'draw_reset',
          to: p.email,
          eventId: e.id,
          participantId: p.id,
          idempotencyKey: `draw-reset:${e.id}:${generation}:${p.id}`,
        });
      }
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'draw.reset', meta: { generation, count: included.length } });
      return { ok: true };
    },
  );

  app.post(
    '/api/admin/events/:eventId/notify-draw-ready',
    { ...auth, schema: { params: S.idParams('eventId') }, config: adminRate(5, '10 minutes') },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      if (e.status !== 'drawn') throw conflict('The draw has not been made yet.');
      const people = await db('participants').where({ event_id: e.id, included_in_draw: true, status: 'active' });
      let queued = 0;
      for (const p of people) {
        const res = await email.queue({
          template: 'draw_ready',
          to: p.email,
          eventId: e.id,
          participantId: p.id,
          idempotencyKey: `draw-ready:${e.id}:${e.draw_generation}:${p.id}`,
        });
        if (!res.duplicate) queued++;
      }
      await db('events').where({ id: e.id }).update({ draw_ready_notified_at: now(), updated_at: now() });
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'draw.ready_notified', meta: { count: queued } });
      return { ok: true, queued, alreadyNotified: people.length - queued };
    },
  );

  /* ---------------------------------------------------------------------- reminders */

  async function reminderAudience(e, type) {
    const cooldownMs = cfg.reminders.cooldownHours * 3600_000;
    let q = db('participants').where({ event_id: e.id, status: 'active' });
    if (type === 'not_verified') {
      if (e.status !== 'open') return { error: 'Verification reminders are only available before the draw.' };
      q = q.whereNull('verified_at');
    } else if (type === 'not_ready') {
      if (e.status !== 'open') return { error: 'Joining reminders are only available before the draw.' };
      q = q.whereNotNull('verified_at').whereNotExists(db('participant_keys').whereRaw('participant_keys.participant_id = participants.id').whereNull('revoked_at'));
    } else {
      if (e.status !== 'drawn') return { error: 'Reveal reminders are available once the draw has been made.' };
      q = q.where({ included_in_draw: true, has_revealed: false });
    }
    const people = await q.orderBy('name');
    const cutoff = now() - cooldownMs;
    const ready = people.filter((p) => !p.last_reminder_at || Number(p.last_reminder_at) < cutoff);
    return { people, ready, cooling: people.length - ready.length };
  }

  app.get(
    '/api/admin/events/:eventId/reminders',
    {
      ...auth,
      schema: {
        params: S.idParams('eventId'),
        querystring: S.obj({ type: { type: 'string', enum: Object.keys(REMINDER_TYPES) } }, ['type']),
      },
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      const a = await reminderAudience(e, request.query.type);
      if (a.error) return { available: false, reason: a.error, audience: [], eligible: 0, coolingDown: 0 };
      return {
        available: true,
        type: request.query.type,
        template: REMINDER_TYPES[request.query.type].template,
        cooldownHours: cfg.reminders.cooldownHours,
        eligible: a.ready.length,
        coolingDown: a.cooling,
        audience: a.ready.map((p) => ({ id: p.id, name: p.name, email: p.email, lastReminderAt: iso(p.last_reminder_at) })),
      };
    },
  );

  app.post(
    '/api/admin/events/:eventId/reminders',
    {
      ...auth,
      schema: { params: S.idParams('eventId'), body: S.obj({ type: { type: 'string', enum: Object.keys(REMINDER_TYPES) } }, ['type']) },
      config: adminRate(10, '10 minutes'),
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      const { type } = request.body;
      const a = await reminderAudience(e, type);
      if (a.error) throw conflict(a.error);
      const windowId = Math.floor(now() / (cfg.reminders.cooldownHours * 3600_000));
      let queued = 0;
      for (const p of a.ready) {
        const res = await email.queue({
          template: REMINDER_TYPES[type].template,
          to: p.email,
          eventId: e.id,
          participantId: p.id,
          idempotencyKey: `reminder:${type}:${p.id}:${windowId}`,
        });
        if (!res.duplicate) {
          queued++;
          await db('participants').where({ id: p.id }).update({ last_reminder_at: now(), updated_at: now() });
        }
      }
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'reminders.sent', meta: { type, count: queued } });
      return { ok: true, queued, skippedCoolingDown: a.cooling };
    },
  );

  /* -------------------------------------------------------------------- announcements */

  async function announcementAudience(e, audience) {
    let q = db('participants').where({ event_id: e.id, status: 'active' });
    if (audience === 'verified') q = q.whereNotNull('verified_at');
    if (audience === 'not_verified') q = q.whereNull('verified_at');
    if (audience === 'not_revealed') q = q.where({ included_in_draw: true, has_revealed: false });
    return q;
  }

  app.get(
    '/api/admin/events/:eventId/announcement/audience',
    { ...auth, schema: { params: S.idParams('eventId'), querystring: S.obj({ audience: { type: 'string', enum: AUDIENCES } }, ['audience']) } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      const people = await announcementAudience(e, request.query.audience);
      return { count: people.length };
    },
  );

  app.post(
    '/api/admin/events/:eventId/announcement',
    {
      ...auth,
      schema: {
        params: S.idParams('eventId'),
        body: S.obj({ subject: S.str(120, { minLength: 3 }), message: S.str(3000, { minLength: 3 }), audience: { type: 'string', enum: AUDIENCES } }, [
          'subject',
          'message',
          'audience',
        ]),
      },
      config: adminRate(5, '10 minutes'),
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      if (e.status === 'draft') throw conflict('Open the event before sending announcements.');
      const subject = cleanName(request.body.subject, 120);
      const message = cleanText(request.body.message, 3000);
      if (!subject || !message) throw badRequest('Subject and message are required.');
      const people = await announcementAudience(e, request.body.audience);
      const batch = randomToken(9);
      for (const p of people) {
        await email.queue({
          template: 'announcement',
          to: p.email,
          eventId: e.id,
          participantId: p.id,
          params: { subject, message },
          idempotencyKey: `announce:${batch}:${p.id}`,
        });
      }
      await audit(db, {
        adminId: request.admin.id,
        eventId: e.id,
        action: 'announcement.sent',
        meta: { subject, audience: request.body.audience, count: people.length },
      });
      return { ok: true, queued: people.length };
    },
  );

  /* ----------------------------------------------------------------- delivery & preview */

  app.get('/api/admin/events/:eventId/emails', { ...auth, schema: { params: S.idParams('eventId') } }, async (request) => {
    const e = await loadEvent(request.params.eventId);
    // Operational emails only: relay notifications and sign-in codes are private and never listed.
    const rows = await db('email_notifications as n')
      .leftJoin('participants as p', 'p.id', 'n.participant_id')
      .where({ 'n.event_id': e.id, 'n.visibility': 'operational' })
      .orderBy('n.id', 'desc')
      .limit(300)
      .select('n.id', 'n.template', 'n.to_email', 'n.status', 'n.last_error_code', 'n.attempts', 'n.created_at', 'n.sent_at', 'p.name');
    return {
      emails: rows.map((r) => ({
        id: r.id,
        template: r.template,
        to: r.to_email,
        name: r.name,
        status: r.status,
        errorCode: r.last_error_code,
        attempts: r.attempts,
        queuedAt: iso(r.created_at),
        sentAt: iso(r.sent_at),
      })),
    };
  });

  const PREVIEWABLE = ['invitation', 'draw_ready', 'reminder_verify', 'reminder_setup', 'reminder_reveal', 'announcement', 'draw_reset', 'new_message', 'new_reply'];

  app.get(
    '/api/admin/events/:eventId/email-preview',
    {
      ...auth,
      schema: {
        params: S.idParams('eventId'),
        querystring: S.obj({ template: { type: 'string', enum: PREVIEWABLE }, subject: S.str(120), message: S.str(3000) }, ['template']),
      },
    },
    async (request, reply) => {
      const e = await loadEvent(request.params.eventId);
      const sample = { name: 'Alex Example' };
      const link = `${cfg.appUrl}/app`;
      const html = templates[request.query.template]({
        org: e.organisation_name,
        tz: cfg.timezone,
        participant: sample,
        event: e,
        link,
        expiresHours: cfg.tokens.inviteTtlHours,
        subject: request.query.subject || 'Your announcement subject',
        message: request.query.message || 'Your announcement message will appear here.',
      }).html;
      reply
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'")
        .header('X-Frame-Options', 'SAMEORIGIN')
        .type('text/html; charset=utf-8');
      return html.replace('<head>', '<head><base target="_blank">');
    },
  );

  app.post('/api/admin/email-test', { ...auth, config: adminRate(3, '10 minutes') }, async (request) => {
    await email.queue({
      template: 'test',
      to: request.admin.email,
      adminId: request.admin.id,
      idempotencyKey: `test:${request.admin.id}:${randomToken(9)}`,
    });
    await audit(db, { adminId: request.admin.id, action: 'admin.email_test' });
    return { ok: true, to: request.admin.email, driver: cfg.email.driver };
  });
}
