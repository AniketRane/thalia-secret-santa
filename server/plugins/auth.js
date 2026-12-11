import { now } from '../db/index.js';
import { randomToken, timingSafeEqualStr } from '../lib/security.js';
import { unauthorized, forbidden } from '../lib/errors.js';

/**
 * Sessions, CSRF protection and role guards.
 *
 * - Session cookies are random 256-bit tokens; the database stores only an HMAC of them.
 * - Admin and participant sessions use separate cookies and separate guards, so a participant
 *   session can never satisfy an admin check (no privilege escalation via role fields).
 * - CSRF: double-submit token (non-HttpOnly cookie echoed in the X-CSRF-Token header) on every
 *   state-changing /api request, plus an Origin check when the browser sends one.
 */
export function registerAuth(app) {
  const { cfg, db, hasher } = app;
  const secure = cfg.sessions.secureCookies;
  const prefix = secure ? '__Host-' : '';
  const COOKIE = { admin: `${prefix}tss_admin`, participant: `${prefix}tss_part` };
  const CSRF_COOKIE = `${prefix}tss_csrf`;
  const appOrigin = new URL(cfg.appUrl).origin;

  const cookieOpts = (maxAgeSec, httpOnly = true) => ({
    path: '/',
    httpOnly,
    secure,
    sameSite: 'lax',
    maxAge: maxAgeSec,
  });

  async function createSession(reply, { kind, adminId = null, mfaPending = false, participantEmail = null, participantId = null }) {
    const token = randomToken();
    const ttlHours = kind === 'admin' ? cfg.sessions.adminTtlHours : cfg.sessions.participantTtlHours;
    const ttlMs = (mfaPending ? 0.25 : ttlHours) * 3600_000; // pending-MFA sessions live 15 minutes
    await db('sessions').insert({
      id: hasher(`session:${token}`),
      kind,
      admin_id: adminId,
      mfa_pending: mfaPending,
      participant_email: participantEmail,
      participant_id: participantId,
      created_at: now(),
      expires_at: now() + ttlMs,
    });
    reply.setCookie(COOKIE[kind], token, cookieOpts(Math.floor(ttlMs / 1000)));
    return token;
  }

  async function loadSession(request, kind) {
    const token = request.cookies?.[COOKIE[kind]];
    if (!token || token.length > 100) return null;
    const row = await db('sessions').where({ id: hasher(`session:${token}`), kind }).first();
    if (!row) return null;
    if (Number(row.expires_at) < now()) {
      await db('sessions').where({ id: row.id }).delete();
      return null;
    }
    return row;
  }

  async function destroySession(request, reply, kind) {
    const token = request.cookies?.[COOKIE[kind]];
    if (token) await db('sessions').where({ id: hasher(`session:${token}`) }).delete();
    reply.clearCookie(COOKIE[kind], { path: '/' });
  }

  function ensureCsrfCookie(request, reply) {
    let token = request.cookies?.[CSRF_COOKIE];
    if (!token || !/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
      token = randomToken();
      reply.setCookie(CSRF_COOKIE, token, cookieOpts(60 * 60 * 24 * 30, false));
    }
    return token;
  }

  /** Rate-limit key derived from the session cookie (falls back to IP when signed out). */
  function rateKey(request, kind) {
    const token = request.cookies?.[COOKIE[kind]];
    return token && token.length <= 100 ? `${kind}:${hasher(`session:${token}`).slice(0, 24)}` : `ip:${request.ip}`;
  }

  app.decorate('sessions', { create: createSession, load: loadSession, destroy: destroySession, ensureCsrfCookie, rateKey });

  // CSRF + Origin checks for every state-changing API call.
  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const origin = request.headers.origin;
    if (origin && origin !== appOrigin) throw forbidden('Cross-origin request blocked.');
    const header = request.headers['x-csrf-token'];
    const cookie = request.cookies?.[CSRF_COOKIE];
    if (!header || !cookie || !timingSafeEqualStr(header, cookie)) {
      throw forbidden('Your session security token is missing or expired. Please reload the page.');
    }
  });

  /* ------------------------------------------------------------------------ guards */

  app.decorate('requireAdmin', async (request) => {
    const session = await loadSession(request, 'admin');
    if (!session || !session.admin_id || session.mfa_pending) throw unauthorized('Please sign in as an organiser.');
    const admin = await db('admins').where({ id: session.admin_id }).first();
    if (!admin) throw unauthorized('Please sign in as an organiser.');
    request.admin = admin;
    request.adminSession = session;
  });

  app.decorate('requireParticipant', async (request) => {
    const session = await loadSession(request, 'participant');
    if (!session || !session.participant_id) throw unauthorized('Please sign in to continue.');
    const participant = await db('participants').where({ id: session.participant_id }).first();
    if (
      !participant ||
      participant.status !== 'active' ||
      !participant.verified_at ||
      participant.email !== session.participant_email
    ) {
      throw unauthorized('Please sign in to continue.');
    }
    const event = await db('events').where({ id: participant.event_id }).first();
    if (!event || event.status === 'draft') throw forbidden('This event is not open yet.');
    request.participant = participant;
    request.event = event;
    request.participantSession = session;
  });
}
