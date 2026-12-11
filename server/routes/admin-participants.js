import { now, insertId } from '../db/index.js';
import { S, parseId, normalizeEmail, cleanName } from '../lib/validation.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { parseCsv, toCsv } from '../lib/csv.js';
import { audit } from '../services/audit.js';
import { loadAdminParticipants, adminParticipantView, queueInvitation } from '../services/participants.js';
import { isUniqueViolation } from '../services/jobs.js';

const PRE_DRAW = new Set(['draft', 'open']);
const MAX_IMPORT_ROWS = 1000;

export default async function adminParticipantRoutes(app) {
  const { db, cfg, email } = app;
  const auth = { preHandler: app.requireAdmin };

  async function loadEvent(id) {
    const e = await db('events').where({ id: parseId(id) }).first();
    if (!e) throw notFound('Event not found.');
    return e;
  }

  function assertEditable(e) {
    if (!PRE_DRAW.has(e.status)) {
      throw conflict('Participants cannot be changed after the draw, because that would silently invalidate assignments.', 'locked_after_draw');
    }
  }

  async function loadParticipant(e, pid) {
    const p = await db('participants').where({ id: parseId(pid), event_id: e.id }).first();
    if (!p) throw notFound('Participant not found.');
    return p;
  }

  async function viewOf(id) {
    const p = await db('participants').where({ id }).first();
    const key = await db('participant_keys').where({ participant_id: id }).whereNull('revoked_at').first('id');
    const inv = await db('email_notifications')
      .where({ participant_id: id })
      .whereIn('template', ['invitation', 'reminder_verify'])
      .orderBy('id', 'desc')
      .first();
    return adminParticipantView(p, { keyReady: Boolean(key), invitation: inv });
  }

  /* ------------------------------------------------------------------------- listing */

  app.get(
    '/api/admin/events/:eventId/participants',
    {
      ...auth,
      schema: {
        params: S.idParams('eventId'),
        querystring: S.obj({
          q: S.str(120),
          verification: { type: 'string', enum: ['all', 'verified', 'unverified'] },
          draw: { type: 'string', enum: ['all', 'drawn', 'not_drawn'] },
          status: { type: 'string', enum: ['all', 'active', 'removed'] },
        }),
      },
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      const { q = '', verification = 'all', draw = 'all', status = 'all' } = request.query;
      const needle = q.trim().toLowerCase();
      const all = await loadAdminParticipants(db, e.id);
      const list = all.filter(
        (p) =>
          (!needle || p.name.toLowerCase().includes(needle) || p.email.includes(needle)) &&
          (verification === 'all' || (verification === 'verified') === p.verified) &&
          (draw === 'all' || (draw === 'drawn') === p.hasDrawn) &&
          (status === 'all' || p.status === status),
      );
      return { participants: list, total: all.length };
    },
  );

  /* ---------------------------------------------------------------------- add / edit */

  app.post(
    '/api/admin/events/:eventId/participants',
    { ...auth, schema: { params: S.idParams('eventId'), body: S.obj({ name: S.str(200), email: S.str(254) }, ['name', 'email']) } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      const name = cleanName(request.body.name);
      const addr = normalizeEmail(request.body.email);
      if (!name) throw badRequest('Please enter the participant’s full name.');
      if (!addr) throw badRequest('Please enter a valid email address.');
      let id;
      try {
        id = await insertId(db, 'participants', { event_id: e.id, name, email: addr, created_at: now(), updated_at: now() });
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict('Someone with this email address is already in this event.', 'duplicate_email');
        throw err;
      }
      if (e.status === 'open') {
        await queueInvitation({ db, email, participant: await db('participants').where({ id }).first(), eventId: e.id });
      }
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participant.added', targetType: 'participant', targetId: id });
      return { participant: await viewOf(id) };
    },
  );

  app.patch(
    '/api/admin/events/:eventId/participants/:participantId',
    {
      ...auth,
      schema: { params: S.idParams('eventId', 'participantId'), body: S.obj({ name: S.str(200), email: S.str(254) }) },
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      const p = await loadParticipant(e, request.params.participantId);
      const changes = {};
      if (request.body.name !== undefined) {
        const name = cleanName(request.body.name);
        if (!name) throw badRequest('Please enter the participant’s full name.');
        changes.name = name;
      }
      let emailChanged = false;
      if (request.body.email !== undefined) {
        const addr = normalizeEmail(request.body.email);
        if (!addr) throw badRequest('Please enter a valid email address.');
        if (addr !== p.email) {
          emailChanged = true;
          changes.email = addr;
          // A new address means a new person proving control: reset verification and keys.
          changes.verified_at = null;
          changes.wishlist_sealed = null;
        }
      }
      if (!Object.keys(changes).length) return { participant: await viewOf(p.id) };
      try {
        await db.transaction(async (trx) => {
          await trx('participants').where({ id: p.id }).update({ ...changes, updated_at: now() });
          if (emailChanged) {
            await trx('participant_keys').where({ participant_id: p.id }).whereNull('revoked_at').update({ revoked_at: now() });
            await trx('verification_tokens').where({ participant_id: p.id }).whereNull('used_at').update({ used_at: now() });
            await trx('sessions').where({ participant_id: p.id }).delete();
          }
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict('Someone with this email address is already in this event.', 'duplicate_email');
        throw err;
      }
      if (emailChanged && e.status === 'open' && p.status === 'active') {
        await queueInvitation({ db, email, participant: await db('participants').where({ id: p.id }).first(), eventId: e.id });
      }
      await audit(db, {
        adminId: request.admin.id,
        eventId: e.id,
        action: 'participant.updated',
        targetType: 'participant',
        targetId: p.id,
        meta: { fields: Object.keys(request.body) },
      });
      return { participant: await viewOf(p.id) };
    },
  );

  app.post(
    '/api/admin/events/:eventId/participants/:participantId/remove',
    { ...auth, schema: { params: S.idParams('eventId', 'participantId') } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      const p = await loadParticipant(e, request.params.participantId);
      await db.transaction(async (trx) => {
        await trx('participants').where({ id: p.id }).update({ status: 'removed', updated_at: now() });
        await trx('sessions').where({ participant_id: p.id }).delete();
        await trx('verification_tokens').where({ participant_id: p.id }).whereNull('used_at').update({ used_at: now() });
      });
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participant.removed', targetType: 'participant', targetId: p.id });
      return { participant: await viewOf(p.id) };
    },
  );

  app.post(
    '/api/admin/events/:eventId/participants/:participantId/restore',
    { ...auth, schema: { params: S.idParams('eventId', 'participantId') } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      const p = await loadParticipant(e, request.params.participantId);
      await db('participants').where({ id: p.id }).update({ status: 'active', updated_at: now() });
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participant.restored', targetType: 'participant', targetId: p.id });
      return { participant: await viewOf(p.id) };
    },
  );

  app.post(
    '/api/admin/events/:eventId/participants/:participantId/resend-invite',
    {
      ...auth,
      schema: { params: S.idParams('eventId', 'participantId') },
      config: { rateLimit: { max: 30, timeWindow: '10 minutes', keyGenerator: (r) => app.sessions.rateKey(r, 'admin') } },
    },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      if (e.status !== 'open') throw conflict('Invitations can be sent while the event is open (before the draw).');
      const p = await loadParticipant(e, request.params.participantId);
      if (p.status !== 'active') throw conflict('Restore this participant before inviting them.');
      const cooldown = cfg.reminders.inviteResendCooldownSeconds * 1000;
      if (p.invited_at && Number(p.invited_at) > now() - cooldown) {
        throw conflict(`An invitation was sent moments ago. Please wait ${cfg.reminders.inviteResendCooldownSeconds / 60} minutes before resending.`, 'cooldown');
      }
      await queueInvitation({ db, email, participant: p, eventId: e.id });
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participant.invite_resent', targetType: 'participant', targetId: p.id });
      return { participant: await viewOf(p.id) };
    },
  );

  /* -------------------------------------------------------------------------- CSV */

  app.get('/api/admin/participants/template.csv', auth, async (request, reply) => {
    reply.header('Content-Disposition', 'attachment; filename="participants-template.csv"').type('text/csv; charset=utf-8');
    return toCsv(['name', 'email'], [
      ['Alex Example', 'alex.example@example.com'],
      ['Sam Sample', 'sam.sample@example.com'],
    ]);
  });

  async function validateCsv(e, csv) {
    let rows;
    try {
      rows = parseCsv(csv, { maxRows: MAX_IMPORT_ROWS + 1 });
    } catch (err) {
      throw badRequest(err.message);
    }
    if (!rows.length) throw badRequest('The file is empty.');
    let nameIdx = 0;
    let emailIdx = 1;
    let start = 0;
    const header = rows[0].map((h) => h.trim().toLowerCase());
    if (header.some((h) => h.includes('email'))) {
      emailIdx = header.findIndex((h) => h.includes('email'));
      nameIdx = header.findIndex((h) => h === 'name' || h.includes('name'));
      if (nameIdx === -1) throw badRequest('The header row needs a "name" column.');
      start = 1;
    }
    const body = rows.slice(start);
    if (body.length > MAX_IMPORT_ROWS) throw badRequest(`Import at most ${MAX_IMPORT_ROWS} participants at a time.`);
    const existing = new Set((await db('participants').where({ event_id: e.id }).select('email')).map((r) => r.email));
    const seen = new Map();
    const result = body.map((cols, i) => {
      const line = i + start + 1;
      const rawName = cols[nameIdx] ?? '';
      const rawEmail = cols[emailIdx] ?? '';
      const errors = [];
      const name = cleanName(rawName);
      const addr = normalizeEmail(rawEmail);
      if (!name) errors.push('Missing or too-long name');
      if (!addr) errors.push('Invalid email address');
      if (addr && existing.has(addr)) errors.push('Already in this event');
      if (addr && seen.has(addr)) errors.push(`Duplicate of line ${seen.get(addr)}`);
      if (addr && !seen.has(addr)) seen.set(addr, line);
      return { line, name: name ?? rawName.slice(0, 120), email: addr ?? rawEmail.slice(0, 254), valid: errors.length === 0, errors };
    });
    return { rows: result, validCount: result.filter((r) => r.valid).length, errorCount: result.filter((r) => !r.valid).length };
  }

  const csvBody = S.obj({ csv: S.str(512_000) }, ['csv']);

  app.post(
    '/api/admin/events/:eventId/participants/import/validate',
    { ...auth, schema: { params: S.idParams('eventId'), body: csvBody } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      return validateCsv(e, request.body.csv);
    },
  );

  app.post(
    '/api/admin/events/:eventId/participants/import',
    { ...auth, schema: { params: S.idParams('eventId'), body: csvBody } },
    async (request) => {
      const e = await loadEvent(request.params.eventId);
      assertEditable(e);
      const { rows, errorCount } = await validateCsv(e, request.body.csv);
      const valid = rows.filter((r) => r.valid);
      if (!valid.length) throw badRequest('There are no valid rows to import.');
      const ids = [];
      await db.transaction(async (trx) => {
        for (const r of valid) {
          ids.push(await insertId(trx, 'participants', { event_id: e.id, name: r.name, email: r.email, created_at: now(), updated_at: now() }));
        }
      });
      if (e.status === 'open') {
        for (const id of ids) await queueInvitation({ db, email, participant: await db('participants').where({ id }).first(), eventId: e.id });
      }
      await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participants.imported', meta: { imported: ids.length, skipped: errorCount } });
      return { imported: ids.length, skipped: errorCount };
    },
  );

  /** Operational statuses only. Contains no assignment, thread or message information. */
  app.get('/api/admin/events/:eventId/participants/export.csv', { ...auth, schema: { params: S.idParams('eventId') } }, async (request, reply) => {
    const e = await loadEvent(request.params.eventId);
    const list = await loadAdminParticipants(db, e.id);
    await audit(db, { adminId: request.admin.id, eventId: e.id, action: 'participants.exported', meta: { count: list.length } });
    const safeTitle = e.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'event';
    reply.header('Content-Disposition', `attachment; filename="${safeTitle}-participants.csv"`).type('text/csv; charset=utf-8');
    return toCsv(
      ['name', 'email', 'status', 'stage', 'email_verified', 'verified_at', 'joined', 'included_in_draw', 'has_drawn', 'invitation_status', 'invited_at'],
      list.map((p) => [
        p.name,
        p.email,
        p.status,
        p.stage,
        p.verified ? 'yes' : 'no',
        p.verifiedAt ?? '',
        p.keyReady ? 'yes' : 'no',
        p.includedInDraw ? 'yes' : 'no',
        p.hasDrawn ? 'yes' : 'no',
        p.invitation?.status ?? 'not_sent',
        p.invitedAt ?? '',
      ]),
    );
  });
}
