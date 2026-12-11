import { now } from '../../db/index.js';
import { randomToken, randomNumericCode } from '../../lib/security.js';
import { isUniqueViolation } from '../jobs.js';
import { templates, PRIVATE_TEMPLATES } from './templates.js';
import { MailError } from './mailer.js';

/**
 * Central email service.
 *
 * Flow: queue() records an `email_notifications` row (UNIQUE idempotency key) and enqueues an
 * `email.send` job holding only the notification id. The job handler renders the template at
 * send time — which is also where single-use tokens are minted — so raw tokens are never
 * written to the database, the job table or logs.
 */
export function createEmailService({ db, cfg, mailer, jobs, hasher, log }) {
  async function queue({ template, to, eventId = null, participantId = null, adminId = null, params = {}, idempotencyKey }) {
    if (!templates[template]) throw new Error(`Unknown template ${template}`);
    const ts = now();
    let id;
    try {
      const [row] = await db('email_notifications').insert(
        {
          event_id: eventId,
          participant_id: participantId,
          admin_id: adminId,
          to_email: to,
          template,
          visibility: PRIVATE_TEMPLATES.has(template) ? 'private' : 'operational',
          params: JSON.stringify(params),
          idempotency_key: idempotencyKey,
          status: 'queued',
          created_at: ts,
          updated_at: ts,
        },
        ['id'],
      );
      id = typeof row === 'object' ? row.id : row;
    } catch (err) {
      if (isUniqueViolation(err)) return { duplicate: true };
      throw err;
    }
    await jobs.enqueue('email.send', { notificationId: id }, { idempotencyKey: `email:${id}`, maxAttempts: 6 });
    return { id, duplicate: false };
  }

  async function mintVerificationToken({ purpose, participantId = null, email, ttlMs, withCode = false }) {
    const token = randomToken();
    const code = withCode ? randomNumericCode(8) : null;
    await db('verification_tokens').insert({
      purpose,
      participant_id: participantId,
      email,
      token_hash: hasher(token),
      code_hash: code ? hasher(`${email}:${code}`) : null,
      attempts: 0,
      expires_at: now() + ttlMs,
      created_at: now(),
    });
    return { token, code };
  }

  async function render(n) {
    const params = n.params ? JSON.parse(n.params) : {};
    const base = { org: cfg.organisationName, tz: cfg.timezone };
    const event = n.event_id ? await db('events').where({ id: n.event_id }).first() : null;
    const participant = n.participant_id ? await db('participants').where({ id: n.participant_id }).first() : null;
    if (event) base.org = event.organisation_name || base.org;
    const appLink = `${cfg.appUrl}/app`;

    switch (n.template) {
      case 'invitation':
      case 'reminder_verify': {
        if (!participant || participant.status !== 'active') throw new MailError('participant_inactive', true);
        const ttl = cfg.tokens.inviteTtlHours;
        const { token } = await mintVerificationToken({
          purpose: 'invite',
          participantId: participant.id,
          email: participant.email,
          ttlMs: ttl * 3600_000,
        });
        // Token travels in the URL fragment-free query; the SPA POSTs it, so link scanners that
        // merely GET the page cannot consume it.
        const link = `${cfg.appUrl}/verify?token=${encodeURIComponent(token)}`;
        return templates[n.template]({ ...base, participant, event, link, expiresHours: ttl });
      }
      case 'signin': {
        const ttl = cfg.tokens.signinTtlMinutes;
        const { token, code } = await mintVerificationToken({
          purpose: 'signin',
          email: n.to_email,
          ttlMs: ttl * 60_000,
          withCode: true,
        });
        const link = `${cfg.appUrl}/signin/confirm?token=${encodeURIComponent(token)}`;
        return templates.signin({ ...base, code, link, expiresMinutes: ttl });
      }
      case 'admin_password_reset': {
        const admin = await db('admins').where({ id: n.admin_id }).first();
        if (!admin) throw new MailError('admin_missing', true);
        const ttl = cfg.tokens.passwordResetTtlMinutes;
        const token = randomToken();
        await db('admin_password_resets').insert({
          admin_id: admin.id,
          token_hash: hasher(token),
          expires_at: now() + ttl * 60_000,
          created_at: now(),
        });
        const link = `${cfg.appUrl}/admin/reset-password?token=${encodeURIComponent(token)}`;
        return templates.admin_password_reset({ ...base, admin, link, expiresMinutes: ttl });
      }
      case 'test':
        return templates.test({ ...base, link: cfg.appUrl });
      case 'new_message':
      case 'new_reply':
        return templates[n.template]({ ...base, link: `${cfg.appUrl}/app/messages` });
      case 'reminder_setup':
        return templates.reminder_setup({ ...base, participant, event, link: `${cfg.appUrl}/app` });
      case 'verified':
      case 'draw_ready':
      case 'reminder_reveal':
      case 'draw_reset':
        if (!participant) throw new MailError('participant_missing', true);
        return templates[n.template]({ ...base, participant, event, link: n.template === 'verified' ? appLink : `${cfg.appUrl}/app/reveal` });
      case 'announcement':
        if (!participant) throw new MailError('participant_missing', true);
        return templates.announcement({ ...base, participant, event, link: appLink, subject: params.subject, message: params.message });
      default:
        throw new MailError('unknown_template', true);
    }
  }

  async function handleSend({ notificationId }, { attempts, maxAttempts }) {
    const n = await db('email_notifications').where({ id: notificationId }).first();
    if (!n || n.status === 'sent') return;
    await db('email_notifications').where({ id: n.id }).update({ status: 'sending', attempts, updated_at: now() });
    try {
      const content = await render(n);
      const res = await mailer.send({ to: n.to_email, ...content, idempotencyKey: `thalia-ss:${n.idempotency_key}` });
      await db('email_notifications')
        .where({ id: n.id })
        .update({ status: 'sent', provider_message_id: res.providerId, last_error_code: null, sent_at: now(), updated_at: now() });
    } catch (err) {
      if (err instanceof MailError && err.rateLimited) {
        // Not a failure: the queue pauses email sending and retries this one shortly.
        await db('email_notifications')
          .where({ id: n.id })
          .update({ status: 'queued', attempts: attempts - 1, last_error_code: err.code, updated_at: now() });
        const e = new Error(err.code);
        e.code = err.code;
        e.rateLimited = true;
        e.retryAfterMs = err.retryAfterMs;
        throw e;
      }
      const code = err instanceof MailError ? err.code : 'internal_error';
      const permanent = err instanceof MailError ? err.permanent : false;
      const final = permanent || attempts >= maxAttempts;
      await db('email_notifications')
        .where({ id: n.id })
        .update({ status: final ? 'failed' : 'queued', last_error_code: code, updated_at: now() });
      log?.warn({ notificationId: n.id, template: n.template, code, attempts }, 'email delivery failed');
      const e = new Error(code);
      e.code = code;
      e.permanent = permanent;
      throw e;
    }
  }

  // Stay under the provider's request rate (Resend's default is 2 requests/second). The dev and
  // test drivers send instantly.
  const perSecond = cfg.email.driver === 'resend' ? cfg.email.ratePerSecond : 0;
  jobs.register('email.send', handleSend, { minIntervalMs: perSecond > 0 ? Math.ceil(1000 / perSecond) : 0 });

  return { queue, render };
}
