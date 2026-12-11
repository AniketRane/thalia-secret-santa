import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, adminClient, createEvent, eventWithParticipants, runDraw, lastMailTo } from './helpers.js';
import { sanitizeAuditMeta } from '../../server/services/audit.js';

describe('participant management', () => {
  test('add, edit, search, filter, remove and restore participants', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      const base = `/api/admin/events/${event.id}/participants`;
      const a = await admin.post(base, { name: '  Asha   Rao ', email: ' Asha.Rao@Test.Example ' });
      assert.equal(a.status, 200);
      assert.equal(a.json.participant.name, 'Asha Rao');
      assert.equal(a.json.participant.email, 'asha.rao@test.example', 'emails are normalised');
      const dup = await admin.post(base, { name: 'Asha Again', email: 'ASHA.RAO@test.example' });
      assert.equal(dup.status, 409, 'duplicate emails are rejected');
      assert.equal((await admin.post(base, { name: 'No Email', email: 'not-an-email' })).status, 400);
      await admin.post(base, { name: 'Ben Iyer', email: 'ben@test.example' });

      const edited = await admin.patch(`${base}/${a.json.participant.id}`, { name: 'Asha R.' });
      assert.equal(edited.json.participant.name, 'Asha R.');
      const search = await admin.get(`${base}?q=ben`);
      assert.deepEqual(search.json.participants.map((p) => p.name), ['Ben Iyer']);
      const unverified = await admin.get(`${base}?verification=unverified`);
      assert.equal(unverified.json.participants.length, 2);

      const removed = await admin.post(`${base}/${a.json.participant.id}/remove`);
      assert.equal(removed.json.participant.stage, 'removed');
      const active = await admin.get(`${base}?status=active`);
      assert.equal(active.json.participants.length, 1);
      const restored = await admin.post(`${base}/${a.json.participant.id}/restore`);
      assert.equal(restored.json.participant.status, 'active');
      // IDOR: participant ids from another event are not reachable through this event.
      const other = await createEvent(admin, { title: 'Other' });
      assert.equal((await admin.patch(`/api/admin/events/${other.id}/participants/${a.json.participant.id}`, { name: 'x' })).status, 404);
    } finally {
      await ctx.close();
    }
  });

  test('CSV import validates rows before importing', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Existing One', email: 'existing@test.example' });
      const csv = [
        'Full Name,Work Email',
        'Cara Csv,cara@test.example',
        '"Dev, Jr.",dev@test.example',
        'Bad Email,not-an-email',
        ',missing.name@test.example',
        'Dupe One,dupe@test.example',
        'Dupe Two,DUPE@test.example',
        'Already Here,existing@test.example',
      ].join('\n');
      const v = await admin.post(`/api/admin/events/${event.id}/participants/import/validate`, { csv });
      assert.equal(v.status, 200, v.body);
      assert.equal(v.json.validCount, 3);
      assert.equal(v.json.errorCount, 4);
      const errs = Object.fromEntries(v.json.rows.filter((r) => !r.valid).map((r) => [r.line, r.errors.join('; ')]));
      assert.match(errs[4], /Invalid email/);
      assert.match(errs[5], /name/);
      assert.match(errs[7], /Duplicate of line 6/);
      assert.match(errs[8], /Already in this event/);
      assert.equal(await ctx.db('participants').count({ c: '*' }).first().then((r) => Number(r.c)), 1, 'validation imports nothing');
      const imp = await admin.post(`/api/admin/events/${event.id}/participants/import`, { csv });
      assert.deepEqual(imp.json, { imported: 3, skipped: 4 });
      const list = await admin.get(`/api/admin/events/${event.id}/participants`);
      assert.ok(list.json.participants.some((p) => p.name === 'Dev, Jr.'));
      const tpl = await admin.get('/api/admin/participants/template.csv');
      assert.match(tpl.body, /^name,email/);
    } finally {
      await ctx.close();
    }
  });

  test('CSV export contains statuses only and neutralises formulas', async () => {
    const ctx = await setup();
    try {
      const { admin, event } = await eventWithParticipants(ctx, ['Eve Export', 'Finn Formula']);
      await ctx.db('participants').where({ name: 'Finn Formula' }).update({ name: '=cmd|calc' });
      await runDraw(admin, event);
      const res = await admin.get(`/api/admin/events/${event.id}/participants/export.csv`);
      assert.equal(res.status, 200);
      assert.match(res.headers['content-type'], /text\/csv/);
      const [header, ...lines] = res.body.trim().split('\r\n');
      assert.equal(header, 'name,email,status,stage,email_verified,verified_at,joined,included_in_draw,has_drawn,invitation_status,invited_at');
      assert.ok(lines.some((l) => l.startsWith("'=cmd|calc")));
      for (const l of lines) assert.ok(!/recipient|assign/i.test(l));
    } finally {
      await ctx.close();
    }
  });
});

describe('event lifecycle, reminders and audit', () => {
  test('reminders respect audience and cooldown; previews never include tokens', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['Gia Joined', 'Hal Lazy', 'Ida Idle'], { join: false });
      await people[0].join();
      await people[1].acceptInvite(); // verified (keys are created automatically)
      const preview = await admin.get(`/api/admin/events/${event.id}/reminders?type=not_verified`);
      assert.equal(preview.json.eligible, 1);
      assert.equal(preview.json.audience[0].name, 'Ida Idle');
      ctx.mailer.outbox.length = 0;
      const sent = await admin.post(`/api/admin/events/${event.id}/reminders`, { type: 'not_verified' });
      assert.equal(sent.json.queued, 1);
      const again = await admin.post(`/api/admin/events/${event.id}/reminders`, { type: 'not_verified' });
      assert.equal(again.json.queued, 0, 'cooldown prevents duplicate reminders');
      assert.equal(again.json.skippedCoolingDown, 1);
      await ctx.drain();
      assert.equal(ctx.mailer.outbox.length, 1);
      assert.match(ctx.mailer.outbox[0].text, /\/verify\?token=/, 'verification reminder includes a fresh link');

      const setupRem = await admin.post(`/api/admin/events/${event.id}/reminders`, { type: 'not_ready' });
      assert.equal(setupRem.json.queued, 0, 'verifying creates the key, so nobody is left half-joined');
      const reveal = await admin.post(`/api/admin/events/${event.id}/reminders`, { type: 'not_revealed' });
      assert.equal(reveal.status, 409, 'reveal reminders need a draw');

      const html = await admin.get(`/api/admin/events/${event.id}/email-preview?template=invitation`);
      assert.equal(html.status, 200);
      assert.match(html.headers['content-security-policy'], /default-src 'none'/);
      assert.ok(!html.body.includes('token='));
    } finally {
      await ctx.close();
    }
  });

  test('draw-ready notification is idempotent', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['Jo One', 'Ky Two']);
      await runDraw(admin, event);
      ctx.mailer.outbox.length = 0;
      const first = await admin.post(`/api/admin/events/${event.id}/notify-draw-ready`);
      const second = await admin.post(`/api/admin/events/${event.id}/notify-draw-ready`);
      assert.equal(first.json.queued, 2);
      assert.equal(second.json.queued, 0);
      await ctx.drain();
      assert.equal(ctx.mailer.outbox.length, 2);
      for (const p of people) {
        const mail = lastMailTo(ctx.mailer, p.email);
        assert.ok(!mail.text.includes(people.find((x) => x !== p).name), 'no names of others in draw-ready email');
      }
    } finally {
      await ctx.close();
    }
  });

  test('audit log records admin actions without confidential data', async () => {
    const ctx = await setup();
    try {
      const { admin, event } = await eventWithParticipants(ctx, ['La One', 'Mo Two', 'Ny Three']);
      await runDraw(admin, event);
      const res = await admin.get(`/api/admin/events/${event.id}/audit`);
      const actions = res.json.activity.map((a) => a.action);
      assert.ok(actions.includes('draw.completed'));
      assert.ok(actions.includes('event.opened'));
      const drawEntry = res.json.activity.find((a) => a.action === 'draw.completed');
      assert.deepEqual(Object.keys(drawEntry.meta).sort(), ['generation', 'participantCount']);
      assert.deepEqual(sanitizeAuditMeta({ recipient: 'X', mapping: [1, 2], count: 3, threadId: 'abc' }), { count: 3 });
    } finally {
      await ctx.close();
    }
  });

  test('event settings validation and lifecycle', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin, { budgetMin: 500, budgetMax: 1000, exchangeAt: '2026-12-23T11:30:00.000Z' });
      assert.equal(event.status, 'draft');
      assert.equal(event.organisationName, 'Thalia Technologies Pvt. Ltd.');
      assert.equal((await admin.patch(`/api/admin/events/${event.id}`, { budgetMin: 2000 })).status, 400);
      assert.equal((await admin.patch(`/api/admin/events/${event.id}`, { exchangeAt: 'not a date' })).status, 400);
      const upd = await admin.patch(`/api/admin/events/${event.id}`, { location: 'Cafeteria', messagingEnabled: false });
      assert.equal(upd.json.event.location, 'Cafeteria');
      assert.equal((await admin.post(`/api/admin/events/${event.id}/complete`)).status, 409);
      assert.equal((await admin.post(`/api/admin/events/${event.id}/draw`, { confirm: event.title })).status, 409);
    } finally {
      await ctx.close();
    }
  });

  test('health endpoints and security headers', async () => {
    const ctx = await setup();
    try {
      const c = ctx.client();
      const h = await c.get('/api/health/ready');
      assert.equal(h.json.database, 'ok');
      const cfg = await c.get('/api/config');
      assert.match(cfg.headers['content-security-policy'], /script-src 'self'/);
      assert.match(cfg.headers['content-security-policy'], /frame-ancestors 'none'/);
      assert.equal(cfg.headers['x-content-type-options'], 'nosniff');
      assert.equal(cfg.headers['cache-control'], 'no-store');
      const err = await c.get('/api/does-not-exist');
      assert.equal(err.status, 404);
      assert.ok(!err.body.includes('at '), 'no stack traces');
    } finally {
      await ctx.close();
    }
  });
});
