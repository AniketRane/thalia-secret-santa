import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { setup, adminClient, createEvent, lastMailTo, extractToken, extractCode, Participant, ADMIN_PASSWORD } from './helpers.js';
import { totpAt } from '../../server/lib/security.js';

async function openEventWith(ctx, people) {
  const admin = await adminClient(ctx);
  const event = await createEvent(admin);
  for (const [name, email] of people) await admin.post(`/api/admin/events/${event.id}/participants`, { name, email });
  await admin.post(`/api/admin/events/${event.id}/open`);
  await ctx.drain();
  return { admin, event };
}

describe('invitations and verification', () => {
  test('invitation token works exactly once and binds to the invited participant', async () => {
    const ctx = await setup();
    try {
      await openEventWith(ctx, [['Ivy Invited', 'ivy@test.example']]);
      const mail = lastMailTo(ctx.mailer, 'ivy@test.example');
      assert.ok(mail, 'invitation sent');
      assert.match(mail.subject, /invited/i);
      assert.ok(mail.html.includes('Thalia Technologies Pvt. Ltd.'));
      const token = extractToken(mail, '/verify');
      const c = await ctx.client().init();
      // Unverified visitors cannot use participant features.
      assert.equal((await c.get('/api/me')).status, 401);
      assert.equal((await c.post('/api/auth/invite/verify', { token })).status, 200);
      assert.equal((await c.get('/api/me')).json.participant.email, 'ivy@test.example');
      const again = await (await ctx.client().init()).post('/api/auth/invite/verify', { token });
      assert.equal(again.status, 400, 'token is single-use');
      // Raw tokens are never stored.
      const stored = JSON.stringify(await ctx.db('verification_tokens').select('*')) + JSON.stringify(await ctx.db('jobs').select('*'));
      assert.ok(!stored.includes(token));
    } finally {
      await ctx.close();
    }
  });

  test('expired invitation tokens are rejected', async () => {
    const ctx = await setup();
    try {
      await openEventWith(ctx, [['Ed Expired', 'ed@test.example']]);
      const token = extractToken(lastMailTo(ctx.mailer, 'ed@test.example'), '/verify');
      await ctx.db('verification_tokens').update({ expires_at: Date.now() - 1000 });
      const res = await (await ctx.client().init()).post('/api/auth/invite/verify', { token });
      assert.equal(res.status, 400);
    } finally {
      await ctx.close();
    }
  });

  test('tokens for a removed participant or changed email stop working', async () => {
    const ctx = await setup();
    try {
      const { admin, event } = await openEventWith(ctx, [
        ['Rita Removed', 'rita@test.example'],
        ['Chad Changed', 'chad@test.example'],
      ]);
      const ritaToken = extractToken(lastMailTo(ctx.mailer, 'rita@test.example'), '/verify');
      const chadToken = extractToken(lastMailTo(ctx.mailer, 'chad@test.example'), '/verify');
      const list = (await admin.get(`/api/admin/events/${event.id}/participants`)).json.participants;
      const rita = list.find((p) => p.email === 'rita@test.example');
      const chad = list.find((p) => p.email === 'chad@test.example');
      await admin.post(`/api/admin/events/${event.id}/participants/${rita.id}/remove`);
      await admin.patch(`/api/admin/events/${event.id}/participants/${chad.id}`, { email: 'chad.new@test.example' });
      const c = await ctx.client().init();
      assert.equal((await c.post('/api/auth/invite/verify', { token: ritaToken })).status, 400);
      assert.equal((await c.post('/api/auth/invite/verify', { token: chadToken })).status, 400);
      await ctx.drain();
      assert.ok(lastMailTo(ctx.mailer, 'chad.new@test.example'), 'new address gets a fresh invitation');
    } finally {
      await ctx.close();
    }
  });

  test('only invited addresses can sign in; the response never reveals who is invited', async () => {
    const ctx = await setup();
    try {
      await openEventWith(ctx, [['Sam Signin', 'sam@test.example']]);
      const c = await ctx.client().init();
      const stranger = await c.post('/api/auth/signin/request', { email: 'stranger@test.example' });
      const invited = await c.post('/api/auth/signin/request', { email: 'SAM@test.example ' });
      assert.equal(stranger.status, 200);
      assert.deepEqual(stranger.json, invited.json, 'identical responses prevent enumeration');
      await ctx.drain();
      assert.equal(lastMailTo(ctx.mailer, 'stranger@test.example'), undefined);
      const mail = lastMailTo(ctx.mailer, 'sam@test.example');
      const code = extractCode(mail);
      assert.match(code, /^\d{8}$/);
      // A wrong code fails; the right code signs in and verifies the email.
      const wrong = await c.post('/api/auth/signin/verify', { email: 'sam@test.example', code: code === '00000000' ? '11111111' : '00000000' });
      assert.equal(wrong.status, 400);
      const ok = await c.post('/api/auth/signin/verify', { email: 'sam@test.example', code });
      assert.equal(ok.status, 200, ok.body);
      const me = await c.get('/api/me');
      assert.equal(me.json.participant.name, 'Sam Signin');
      // Code is single use.
      const reuse = await (await ctx.client().init()).post('/api/auth/signin/verify', { email: 'sam@test.example', code });
      assert.equal(reuse.status, 400);
    } finally {
      await ctx.close();
    }
  });

  test('sign-in codes are burned after too many wrong attempts', async () => {
    const ctx = await setup();
    try {
      await openEventWith(ctx, [['Bea Brute', 'bea@test.example']]);
      const c = await ctx.client().init();
      await c.post('/api/auth/signin/request', { email: 'bea@test.example' });
      await ctx.drain();
      const code = extractCode(lastMailTo(ctx.mailer, 'bea@test.example'));
      const wrong = code === '12345678' ? '87654321' : '12345678';
      const statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await c.post('/api/auth/signin/verify', { email: 'bea@test.example', code: wrong })).status);
      assert.equal(statuses.at(-1), 429);
      const late = await c.post('/api/auth/signin/verify', { email: 'bea@test.example', code });
      assert.equal(late.status, 400, 'correct code no longer works after lockout');
    } finally {
      await ctx.close();
    }
  });

  test('sign-in requests are rate limited per address', async () => {
    const ctx = await setup();
    try {
      await openEventWith(ctx, [['Rae Rate', 'rae@test.example']]);
      const c = await ctx.client().init();
      const statuses = [];
      for (let i = 0; i < 7; i++) statuses.push((await c.post('/api/auth/signin/request', { email: 'rae@test.example' })).status);
      assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
      assert.equal(statuses[5], 429);
      await ctx.drain();
      // Cooldown: only one code was actually emailed despite five accepted requests.
      assert.equal(ctx.mailer.outbox.filter((m) => m.to === 'rae@test.example' && /sign-in/i.test(m.subject)).length, 1);
    } finally {
      await ctx.close();
    }
  });

  test('participants in a draft event cannot sign in', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Drew Draft', email: 'drew@test.example' });
      const c = await ctx.client().init();
      await c.post('/api/auth/signin/request', { email: 'drew@test.example' });
      await ctx.drain();
      assert.equal(ctx.mailer.outbox.length, 0, 'no invitation or code before the event opens');
    } finally {
      await ctx.close();
    }
  });
});

describe('email delivery failures', () => {
  test('transient Resend failures are retried; permanent failures are visible to admins without secrets', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      ctx.mailer.failNext('provider_error', false, 1);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Tess Transient', email: 'tess@test.example' });
      await admin.post(`/api/admin/events/${event.id}/open`);
      await ctx.drain();
      assert.equal(lastMailTo(ctx.mailer, 'tess@test.example'), undefined, 'first attempt failed');
      let row = await ctx.db('email_notifications').where({ to_email: 'tess@test.example' }).first();
      assert.equal(row.status, 'queued');
      await ctx.drain({ includeDelayed: true });
      assert.ok(lastMailTo(ctx.mailer, 'tess@test.example'), 'retry delivered');
      row = await ctx.db('email_notifications').where({ to_email: 'tess@test.example' }).first();
      assert.equal(row.status, 'sent');

      ctx.mailer.failNext('invalid_email_request', true, 1);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Pat Permanent', email: 'pat@test.example' });
      await ctx.drain({ includeDelayed: true });
      const list = (await admin.get(`/api/admin/events/${event.id}/participants`)).json.participants;
      const pat = list.find((p) => p.email === 'pat@test.example');
      assert.equal(pat.invitation.status, 'failed');
      assert.equal(pat.invitation.errorCode, 'invalid_email_request');
      const log = await admin.get(`/api/admin/events/${event.id}/emails`);
      assert.ok(!JSON.stringify(log.json).includes('token'), 'no tokens in delivery log');
      assert.ok(!JSON.stringify(log.json).includes('verify?'), 'no links in delivery log');
    } finally {
      await ctx.close();
    }
  });

  test('duplicate invitation jobs never send duplicate emails', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Dee Dupe', email: 'dee@test.example' });
      await admin.post(`/api/admin/events/${event.id}/open`);
      await admin.post(`/api/admin/events/${event.id}/open`); // second open is refused
      const res = await ctx.app.email.queue({ template: 'invitation', to: 'dee@test.example', eventId: event.id, participantId: 1, idempotencyKey: 'invite:1:1' });
      assert.equal(res.duplicate, true);
      await ctx.drain();
      assert.equal(ctx.mailer.outbox.filter((m) => m.to === 'dee@test.example').length, 1);
    } finally {
      await ctx.close();
    }
  });
});

describe('admin authentication', () => {
  test('wrong passwords lock the account; participant sessions cannot reach admin APIs', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const event = await createEvent(admin);
      await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Pia Part', email: 'pia@test.example' });
      await admin.post(`/api/admin/events/${event.id}/open`);
      const pia = await new Participant(ctx, { name: 'Pia Part', email: 'pia@test.example' }).acceptInvite();
      for (const url of ['/api/admin/events', `/api/admin/events/${event.id}/participants`, '/api/admin/me']) {
        assert.equal((await pia.http.get(url)).status, 401, url);
      }
      assert.equal((await pia.http.post('/api/admin/events', { title: 'Hijack' })).status, 401);

      const c = await ctx.client().init();
      for (let i = 0; i < 5; i++) {
        assert.equal((await c.post('/api/admin/auth/login', { email: 'organiser@test.example', password: 'wrong-password-1A!' })).status, 401);
      }
      const locked = await c.post('/api/admin/auth/login', { email: 'organiser@test.example', password: ADMIN_PASSWORD });
      assert.equal(locked.status, 429);
    } finally {
      await ctx.close();
    }
  });

  test('CSRF token and same origin are required for state-changing requests', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const noCsrf = await admin.req('POST', '/api/admin/events', { title: 'x' }, { headers: { 'x-csrf-token': 'nope' } });
      assert.equal(noCsrf.status, 403);
      const evilOrigin = await admin.req('POST', '/api/admin/events', { title: 'x' }, { headers: { origin: 'https://evil.example' } });
      assert.equal(evilOrigin.status, 403);
      const massAssign = await admin.post('/api/admin/events', { title: 'x', status: 'drawn', draw_state: 'complete' });
      assert.equal(massAssign.status, 400, 'unknown fields are rejected');
    } finally {
      await ctx.close();
    }
  });

  test('TOTP MFA: enable, require at login, reject replay', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const setupRes = await admin.post('/api/admin/me/mfa/setup');
      assert.equal(setupRes.status, 200);
      const { secret } = setupRes.json;
      const step = Math.floor(Date.now() / 30000);
      assert.equal((await admin.post('/api/admin/me/mfa/enable', { code: totpAt(secret, step) })).status, 200);
      const c = await ctx.client().init();
      const login = await c.post('/api/admin/auth/login', { email: 'organiser@test.example', password: ADMIN_PASSWORD });
      assert.equal(login.json.mfaRequired, true);
      assert.equal((await c.get('/api/admin/events')).status, 401, 'pending-MFA session is not authorised');
      const replay = await c.post('/api/admin/auth/mfa', { code: totpAt(secret, step) });
      assert.equal(replay.status, 400, 'the code used for enabling cannot be replayed');
      const ok = await c.post('/api/admin/auth/mfa', { code: totpAt(secret, step + 1) });
      assert.equal(ok.status, 200, ok.body);
      assert.equal((await c.get('/api/admin/events')).status, 200);
    } finally {
      await ctx.close();
    }
  });

  test('password reset by email is single use and signs out other sessions', async () => {
    const ctx = await setup();
    try {
      const admin = await adminClient(ctx);
      const c = await ctx.client().init();
      await c.post('/api/admin/auth/forgot', { email: 'organiser@test.example' });
      await ctx.drain();
      const token = extractToken(lastMailTo(ctx.mailer, 'organiser@test.example'), '/admin/reset-password');
      assert.ok(token);
      assert.equal((await c.post('/api/admin/auth/reset', { token, password: 'short' })).status, 400);
      assert.equal((await c.post('/api/admin/auth/reset', { token, password: 'Brand-New-Passw0rd!' })).status, 200);
      assert.equal((await c.post('/api/admin/auth/reset', { token, password: 'Another-Passw0rd!!' })).status, 400);
      assert.equal((await admin.get('/api/admin/events')).status, 401, 'old session signed out');
    } finally {
      await ctx.close();
    }
  });
});
