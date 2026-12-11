/**
 * Break-glass admin recovery for someone with server access:
 *
 *   npm run admin:reset -- --email you@company.com            # set a new password
 *   npm run admin:reset -- --email you@company.com --disable-mfa
 *
 * Signs the admin out everywhere and clears any lockout.
 */
import { context, parseArgs, promptHidden } from './_util.js';
import { normalizeEmail } from '../lib/validation.js';
import { hashPassword, passwordProblem } from '../lib/security.js';
import { now } from '../db/index.js';
import { audit } from '../services/audit.js';

const args = parseArgs();
const email = normalizeEmail(args.email);
if (!email) {
  console.error('Usage: npm run admin:reset -- --email you@company.com [--disable-mfa] [--keep-password]');
  process.exit(1);
}

const { db } = context();
try {
  const admin = await db('admins').where({ email }).first();
  if (!admin) throw new Error('No admin with that email.');
  const changes = { failed_login_count: 0, locked_until: null, updated_at: now() };
  if (!args['keep-password']) {
    let password = process.env.ADMIN_PASSWORD;
    if (!password) {
      password = await promptHidden('New password (min 12 chars): ');
      const again = await promptHidden('Repeat the password: ');
      if (password !== again) throw new Error('Passwords do not match.');
    }
    const problem = passwordProblem(password, admin);
    if (problem) throw new Error(problem);
    changes.password_hash = await hashPassword(password);
  }
  if (args['disable-mfa']) Object.assign(changes, { totp_enabled: false, totp_secret_enc: null, totp_pending_secret_enc: null, totp_last_step: null });
  await db('admins').where({ id: admin.id }).update(changes);
  await db('sessions').where({ admin_id: admin.id }).delete();
  await audit(db, { adminId: admin.id, action: args['disable-mfa'] ? 'admin.mfa_disabled' : 'admin.password_changed', meta: { reason: 'cli' } });
  console.log(`Admin ${email} updated${args['disable-mfa'] ? ' (two-factor authentication disabled)' : ''}. All their sessions were signed out.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
