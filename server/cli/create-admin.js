/**
 * Creates an organiser (admin) account. There is no public admin sign-up.
 *
 *   npm run admin:create -- --email you@company.com --name "Your Name"
 *
 * The password is read from a hidden prompt, or from ADMIN_PASSWORD for non-interactive use
 * (e.g. a one-off container job). There is no default password.
 */
import { context, parseArgs, promptHidden } from './_util.js';
import { normalizeEmail, cleanName } from '../lib/validation.js';
import { hashPassword, passwordProblem } from '../lib/security.js';
import { now } from '../db/index.js';

const args = parseArgs();
const email = normalizeEmail(args.email);
const name = cleanName(args.name);
if (!email || !name) {
  console.error('Usage: npm run admin:create -- --email you@company.com --name "Your Name"');
  process.exit(1);
}

const { db } = context();
try {
  if (await db('admins').where({ email }).first('id')) {
    throw new Error('An admin with this email already exists. Use `npm run admin:reset` to reset their password.');
  }
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = await promptHidden('Choose a password (min 12 chars): ');
    const again = await promptHidden('Repeat the password: ');
    if (password !== again) throw new Error('Passwords do not match.');
  }
  const problem = passwordProblem(password, { email, name });
  if (problem) throw new Error(problem);
  await db('admins').insert({ email, name, password_hash: await hashPassword(password), created_at: now(), updated_at: now() });
  console.log(`Admin ${email} created. Sign in at /admin/login and enable two-factor authentication under Account.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
