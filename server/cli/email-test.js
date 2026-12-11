/**
 * Sends ONE test email to verify the mail configuration (Resend key, sender domain), without
 * touching any participant.
 *
 *   npm run email:test -- --to you@company.com
 */
import { parseArgs } from './_util.js';
import { loadConfig } from '../config.js';
import { normalizeEmail } from '../lib/validation.js';
import { createMailer } from '../services/email/mailer.js';
import { createDb } from '../db/index.js';
import { templates } from '../services/email/templates.js';

const args = parseArgs();
const to = normalizeEmail(args.to);
if (!to) {
  console.error('Usage: npm run email:test -- --to you@company.com');
  process.exit(1);
}
const cfg = loadConfig();
const db = createDb(cfg.db);
try {
  const mailer = createMailer(cfg, db);
  const content = templates.test({ org: cfg.organisationName, link: cfg.appUrl });
  const res = await mailer.send({ to, ...content, idempotencyKey: `cli-test:${to}:${Date.now()}` });
  console.log(`Sent via "${mailer.name}" driver. Provider id: ${res.providerId}`);
  if (mailer.name === 'log') console.log('MAIL_DRIVER=log: open /dev/mailbox in the app to view it.');
} catch (err) {
  console.error(`Email test failed: ${err.code || err.message}`);
  if (err.code === 'provider_auth_failed') console.error('Resend rejected the API key or the sender domain is not verified.');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
