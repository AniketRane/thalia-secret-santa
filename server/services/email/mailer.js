import crypto from 'node:crypto';
import { now } from '../../db/index.js';

/**
 * Mail transport drivers. All drivers share the same contract:
 *   send({ to, subject, html, text, idempotencyKey }) -> { providerId }
 * and throw a MailError with `permanent` = true/false so the queue knows whether to retry.
 */
export class MailError extends Error {
  constructor(code, permanent, status, { retryAfterMs } = {}) {
    super(code);
    this.code = code;
    this.permanent = permanent;
    this.status = status;
    this.rateLimited = status === 429;
    this.retryAfterMs = retryAfterMs;
  }
}

/** How long Resend asks us to wait (Retry-After or ratelimit-reset, in seconds), clamped to 1s–10min. */
export function retryAfterMs(headers) {
  const raw = Number(headers?.get?.('retry-after') ?? headers?.get?.('ratelimit-reset'));
  const ms = Number.isFinite(raw) && raw > 0 ? raw * 1000 : 2000;
  return Math.min(10 * 60_000, Math.max(1000, ms));
}

function fromHeader(cfg) {
  const name = (cfg.email.fromName || 'Thalia Secret Santa').replace(/["<>\r\n]/g, '');
  return `${name} <${cfg.email.fromEmail}>`;
}

/** Resend HTTP API driver (https://resend.com/docs/api-reference/emails/send-email). */
export function resendMailer(cfg, fetchImpl = globalThis.fetch) {
  return {
    name: 'resend',
    async send({ to, subject, html, text, idempotencyKey }) {
      if (!cfg.email.resendApiKey || !cfg.email.fromEmail) throw new MailError('mail_not_configured', true);
      let res;
      try {
        res = await fetchImpl(`${cfg.email.resendBaseUrl}/emails`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.email.resendApiKey}`,
            'Content-Type': 'application/json',
            // Resend de-duplicates identical requests with the same key for 24h, so a retry after
            // a timeout can never deliver the same email twice.
            'Idempotency-Key': crypto.createHash('sha256').update(idempotencyKey).digest('hex'),
          },
          body: JSON.stringify({
            from: fromHeader(cfg),
            to: [to],
            subject,
            html,
            text,
            ...(cfg.email.replyTo ? { reply_to: cfg.email.replyTo } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new MailError('provider_unreachable', false);
      }
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        return { providerId: body?.id ?? null };
      }
      // Never surface the provider's raw body (it can echo request data); map to a safe code.
      if (res.status === 429) throw new MailError('provider_rate_limited', false, 429, { retryAfterMs: retryAfterMs(res.headers) });
      if (res.status >= 500) throw new MailError('provider_error', false, res.status);
      if (res.status === 401 || res.status === 403) throw new MailError('provider_auth_failed', true, res.status);
      if (res.status === 409) throw new MailError('provider_idempotency_conflict', false, res.status);
      if (res.status === 422 || res.status === 400) throw new MailError('invalid_email_request', true, res.status);
      throw new MailError(`provider_status_${res.status}`, true, res.status);
    },
  };
}

/** Development driver: stores mail in the `dev_mailbox` table, viewable at /dev/mailbox. */
export function logMailer(db) {
  return {
    name: 'log',
    async send({ to, subject, html, text }) {
      const [row] = await db('dev_mailbox').insert({ to_email: to, subject, html, text, created_at: now() }, ['id']);
      return { providerId: `dev-${typeof row === 'object' ? row.id : row}` };
    },
  };
}

/** Test driver: in-memory outbox with failure injection. */
export function testMailer() {
  const outbox = [];
  const failures = [];
  const seenKeys = new Set();
  return {
    name: 'test',
    outbox,
    failNext(code = 'provider_error', permanent = false, times = 1, status = undefined, retryAfterMs = undefined) {
      for (let i = 0; i < times; i++) failures.push({ code, permanent, status, retryAfterMs });
    },
    async send(msg) {
      const f = failures.shift();
      if (f) throw new MailError(f.code, f.permanent, f.status, { retryAfterMs: f.retryAfterMs });
      // Mirror Resend's idempotency behaviour.
      if (seenKeys.has(msg.idempotencyKey)) return { providerId: `test-dup` };
      seenKeys.add(msg.idempotencyKey);
      outbox.push(msg);
      return { providerId: `test-${outbox.length}` };
    },
  };
}

export function createMailer(cfg, db) {
  if (cfg.email.driver === 'resend') return resendMailer(cfg);
  if (cfg.email.driver === 'test') return testMailer();
  return logMailer(db);
}
