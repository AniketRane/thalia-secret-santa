import QRCode from 'qrcode';
import { now, asBool } from '../db/index.js';
import { S, normalizeEmail } from '../lib/validation.js';
import { badRequest, unauthorized, tooMany } from '../lib/errors.js';
import {
  verifyPassword,
  hashPassword,
  passwordProblem,
  generateTotpSecret,
  verifyTotp,
  makeSecretBox,
  randomToken,
} from '../lib/security.js';
import { audit } from '../services/audit.js';

const DUMMY_HASH = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(64).toString('base64');
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

export default async function adminAuthRoutes(app) {
  const { db, cfg, hasher, email } = app;
  const totpBox = makeSecretBox(Buffer.from(cfg.appKey.replace(/^base64:/, ''), 'base64'), 'admin-totp');
  const ipKey = (r) => r.ip;
  const auth = { preHandler: app.requireAdmin };

  const adminView = (a) => ({ id: a.id, name: a.name, email: a.email, mfaEnabled: asBool(a.totp_enabled) });

  app.post(
    '/api/admin/auth/login',
    {
      schema: { body: S.obj({ email: S.str(254), password: S.str(200) }, ['email', 'password']) },
      config: { rateLimit: { max: 10, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const addr = normalizeEmail(request.body.email);
      const admin = addr ? await db('admins').where({ email: addr }).first() : null;
      const generic = unauthorized('Email or password is incorrect.');
      if (admin?.locked_until && Number(admin.locked_until) > now()) {
        await verifyPassword(request.body.password, DUMMY_HASH);
        throw tooMany('This account is temporarily locked after too many failed attempts. Try again in 15 minutes.');
      }
      const ok = await verifyPassword(request.body.password, admin?.password_hash ?? DUMMY_HASH);
      if (!admin || !ok) {
        if (admin) {
          const failures = admin.failed_login_count + 1;
          await db('admins')
            .where({ id: admin.id })
            .update({
              failed_login_count: failures >= MAX_FAILURES ? 0 : failures,
              locked_until: failures >= MAX_FAILURES ? now() + LOCK_MS : admin.locked_until,
              updated_at: now(),
            });
        }
        throw generic;
      }
      await db('admins').where({ id: admin.id }).update({ failed_login_count: 0, locked_until: null, updated_at: now() });
      if (asBool(admin.totp_enabled)) {
        await app.sessions.create(reply, { kind: 'admin', adminId: admin.id, mfaPending: true });
        return { mfaRequired: true };
      }
      await db('admins').where({ id: admin.id }).update({ last_login_at: now() });
      await app.sessions.create(reply, { kind: 'admin', adminId: admin.id });
      return { mfaRequired: false, admin: adminView(admin) };
    },
  );

  app.post(
    '/api/admin/auth/mfa',
    {
      schema: { body: S.obj({ code: S.str(10) }, ['code']) },
      config: { rateLimit: { max: 10, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request, reply) => {
      const session = await app.sessions.load(request, 'admin');
      if (!session || !session.mfa_pending) throw unauthorized('Please sign in again.');
      const admin = await db('admins').where({ id: session.admin_id }).first();
      const secret = admin?.totp_secret_enc ? totpBox.open(admin.totp_secret_enc)?.s : null;
      const step = secret ? verifyTotp(secret, request.body.code.trim(), { lastStep: admin.totp_last_step === null ? null : Number(admin.totp_last_step) }) : null;
      if (step === null) throw badRequest('That code is not valid. Check your authenticator app and try again.');
      await db('admins').where({ id: admin.id }).update({ totp_last_step: step, last_login_at: now(), updated_at: now() });
      await db('sessions').where({ id: session.id }).delete();
      await app.sessions.create(reply, { kind: 'admin', adminId: admin.id });
      return { admin: adminView(admin) };
    },
  );

  app.post('/api/admin/auth/logout', async (request, reply) => {
    await app.sessions.destroy(request, reply, 'admin');
    return { ok: true };
  });

  app.post(
    '/api/admin/auth/forgot',
    {
      schema: { body: S.obj({ email: S.str(254) }, ['email']) },
      config: { rateLimit: { max: 5, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request) => {
      const addr = normalizeEmail(request.body.email);
      const admin = addr ? await db('admins').where({ email: addr }).first() : null;
      if (admin) {
        const recent = await db('admin_password_resets').where({ admin_id: admin.id }).andWhere('created_at', '>', now() - 5 * 60_000).first('id');
        if (!recent) {
          await email.queue({
            template: 'admin_password_reset',
            to: admin.email,
            adminId: admin.id,
            idempotencyKey: `admin-reset:${admin.id}:${randomToken(9)}`,
          });
        }
      }
      return { ok: true, message: 'If that address belongs to an organiser, a reset link is on its way.' };
    },
  );

  app.post(
    '/api/admin/auth/reset',
    {
      schema: { body: S.obj({ token: S.str(100), password: S.str(200) }, ['token', 'password']) },
      config: { rateLimit: { max: 10, timeWindow: '15 minutes', keyGenerator: ipKey } },
    },
    async (request) => {
      const row = await db('admin_password_resets').where({ token_hash: hasher(request.body.token) }).first();
      if (!row || row.used_at || Number(row.expires_at) < now()) throw badRequest('This reset link is invalid or has expired.');
      const admin = await db('admins').where({ id: row.admin_id }).first();
      const problem = passwordProblem(request.body.password, admin);
      if (problem) throw badRequest(problem);
      const used = await db('admin_password_resets').where({ id: row.id }).whereNull('used_at').update({ used_at: now() });
      if (!used) throw badRequest('This reset link was already used.');
      await db('admins')
        .where({ id: admin.id })
        .update({ password_hash: await hashPassword(request.body.password), failed_login_count: 0, locked_until: null, updated_at: now() });
      await db('sessions').where({ admin_id: admin.id }).delete();
      await audit(db, { adminId: admin.id, action: 'admin.password_changed', meta: { reason: 'reset' } });
      return { ok: true };
    },
  );

  /* ------------------------------------------------------------------------ account */

  app.get('/api/admin/me', auth, async (request) => ({ admin: adminView(request.admin) }));

  app.post(
    '/api/admin/me/password',
    {
      ...auth,
      schema: { body: S.obj({ currentPassword: S.str(200), newPassword: S.str(200) }, ['currentPassword', 'newPassword']) },
      config: { rateLimit: { max: 5, timeWindow: '15 minutes', keyGenerator: (r) => app.sessions.rateKey(r, 'admin') } },
    },
    async (request) => {
      const a = request.admin;
      if (!(await verifyPassword(request.body.currentPassword, a.password_hash))) throw badRequest('Your current password is incorrect.');
      const problem = passwordProblem(request.body.newPassword, a);
      if (problem) throw badRequest(problem);
      await db('admins').where({ id: a.id }).update({ password_hash: await hashPassword(request.body.newPassword), updated_at: now() });
      await db('sessions').where({ admin_id: a.id }).whereNot({ id: request.adminSession.id }).delete();
      await audit(db, { adminId: a.id, action: 'admin.password_changed' });
      return { ok: true };
    },
  );

  app.post('/api/admin/me/mfa/setup', auth, async (request) => {
    const a = request.admin;
    if (asBool(a.totp_enabled)) throw badRequest('Two-factor authentication is already enabled.');
    const secret = generateTotpSecret();
    await db('admins').where({ id: a.id }).update({ totp_pending_secret_enc: totpBox.seal({ s: secret }), updated_at: now() });
    const label = encodeURIComponent(`Thalia Secret Santa:${a.email}`);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('Thalia Secret Santa')}&algorithm=SHA1&digits=6&period=30`;
    const qrSvg = await QRCode.toString(otpauthUrl, { type: 'svg', margin: 1, color: { dark: '#123B2A', light: '#FFFFFF' } });
    return { secret, otpauthUrl, qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString('base64')}` };
  });

  app.post('/api/admin/me/mfa/enable', { ...auth, schema: { body: S.obj({ code: S.str(10) }, ['code']) } }, async (request) => {
    const a = request.admin;
    const secret = a.totp_pending_secret_enc ? totpBox.open(a.totp_pending_secret_enc)?.s : null;
    if (!secret) throw badRequest('Start the setup again.');
    const step = verifyTotp(secret, request.body.code.trim());
    if (step === null) throw badRequest('That code is not valid. Check the time on your device and try again.');
    await db('admins').where({ id: a.id }).update({
      totp_secret_enc: a.totp_pending_secret_enc,
      totp_pending_secret_enc: null,
      totp_enabled: true,
      totp_last_step: step,
      updated_at: now(),
    });
    await audit(db, { adminId: a.id, action: 'admin.mfa_enabled' });
    return { ok: true };
  });

  app.post(
    '/api/admin/me/mfa/disable',
    { ...auth, schema: { body: S.obj({ password: S.str(200), code: S.str(10) }, ['password', 'code']) } },
    async (request) => {
      const a = request.admin;
      if (!(await verifyPassword(request.body.password, a.password_hash))) throw badRequest('Your password is incorrect.');
      const secret = a.totp_secret_enc ? totpBox.open(a.totp_secret_enc)?.s : null;
      if (!secret || verifyTotp(secret, request.body.code.trim()) === null) throw badRequest('That code is not valid.');
      await db('admins').where({ id: a.id }).update({ totp_secret_enc: null, totp_enabled: false, totp_last_step: null, updated_at: now() });
      await audit(db, { adminId: a.id, action: 'admin.mfa_disabled' });
      return { ok: true };
    },
  );
}
