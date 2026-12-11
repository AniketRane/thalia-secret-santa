import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { JobQueue } from '../../server/services/jobs.js';
import { resendMailer, retryAfterMs } from '../../server/services/email/mailer.js';

test('rate-limited job types are spaced out (e.g. N emails per second)', async () => {
  const ctx = await setup();
  try {
    const q = new JobQueue({ db: ctx.db, cfg: ctx.cfg });
    const ranAt = [];
    q.register('throttle.test', async () => ranAt.push(Date.now()), { minIntervalMs: 150 });
    for (let i = 0; i < 4; i++) await q.enqueue('throttle.test', { i });
    await q.drain();
    assert.equal(ranAt.length, 4);
    for (let i = 1; i < ranAt.length; i++) assert.ok(ranAt[i] - ranAt[i - 1] >= 140, `gap ${ranAt[i] - ranAt[i - 1]}ms`);
  } finally {
    await ctx.close();
  }
});

test('when Resend rate limits us, email sending pauses and retries without using up attempts', async () => {
  const ctx = await setup();
  try {
    const limit = ctx.app.jobs.limits.get('email.send');
    // Rejected 10 times in a row — more than the 6 attempts an email normally gets.
    ctx.mailer.failNext('provider_rate_limited', false, 10, 429, 3000);
    await ctx.app.email.queue({ template: 'test', to: 'busy@test.example', idempotencyKey: 'rate-test-1' });
    await ctx.app.email.queue({ template: 'test', to: 'busy2@test.example', idempotencyKey: 'rate-test-2' });
    for (let i = 0; i < 10; i++) {
      await ctx.drain();
      assert.ok(limit.pausedUntil > Date.now(), 'email sending is paused');
      // While paused, nothing else of that type is attempted (only one rejection per round).
      limit.pausedUntil = 0; // fast-forward the pause for the test
      await ctx.db('jobs').where({ type: 'email.send', status: 'pending' }).update({ run_at: 0 });
    }
    const rows = await ctx.db('email_notifications').whereIn('idempotency_key', ['rate-test-1', 'rate-test-2']);
    assert.ok(rows.every((r) => r.status === 'queued'), `still queued, not failed: ${JSON.stringify(rows.map((r) => r.status))}`);
    assert.equal(rows.find((r) => r.idempotency_key === 'rate-test-1').last_error_code, 'provider_rate_limited');
    assert.equal(rows.find((r) => r.idempotency_key === 'rate-test-2').last_error_code, null, 'paused queue never tried the second email');
    const jobs = await ctx.db('jobs').where({ type: 'email.send' }).whereIn('status', ['pending', 'failed']);
    assert.ok(jobs.every((j) => j.status === 'pending' && j.attempts === 0), 'no attempts consumed');
    await ctx.drain();
    assert.equal(ctx.mailer.outbox.filter((m) => /busy2?@test/.test(m.to)).length, 2, 'both delivered once the limit lifts');
  } finally {
    await ctx.close();
  }
});

test('Resend 429 responses honour Retry-After', async () => {
  const fake = async () => new Response('{"message":"Too many requests"}', { status: 429, headers: { 'retry-after': '7' } });
  const mailer = resendMailer({ email: { resendApiKey: 're_test', fromEmail: 'santa@example.com', fromName: 'Santa', resendBaseUrl: 'https://resend.invalid' } }, fake);
  await assert.rejects(
    mailer.send({ to: 'a@example.com', subject: 's', html: 'h', text: 't', idempotencyKey: 'k' }),
    (err) => err.rateLimited === true && err.retryAfterMs === 7000 && err.permanent === false,
  );
  assert.equal(retryAfterMs(new Headers()), 2000, 'sensible default');
  assert.equal(retryAfterMs(new Headers({ 'retry-after': '99999' })), 600_000, 'capped at 10 minutes');
});
