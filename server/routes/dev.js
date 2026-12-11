import { iso } from '../db/index.js';
import { S, parseId } from '../lib/validation.js';
import { notFound } from '../lib/errors.js';

/**
 * Development-only mailbox (MAIL_DRIVER=log). Never registered when APP_ENV=production.
 * Lets you click invitation/sign-in links locally without sending real email.
 */
export default async function devRoutes(app) {
  const { db } = app;

  app.get('/api/dev/mailbox', async () => {
    const rows = await db('dev_mailbox').orderBy('id', 'desc').limit(100).select('id', 'to_email', 'subject', 'created_at');
    return { emails: rows.map((r) => ({ id: r.id, to: r.to_email, subject: r.subject, at: iso(r.created_at) })) };
  });

  app.get('/api/dev/mailbox/:id', { schema: { params: S.idParams('id') } }, async (request, reply) => {
    const row = await db('dev_mailbox').where({ id: parseId(request.params.id) }).first();
    if (!row) throw notFound();
    reply
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'")
      .header('X-Frame-Options', 'SAMEORIGIN')
      .type('text/html; charset=utf-8');
    // Open links in a new tab: the preview iframe is sandboxed.
    return row.html.replace('<head>', '<head><base target="_blank">');
  });

  app.delete('/api/dev/mailbox', async () => {
    await db('dev_mailbox').delete();
    return { ok: true };
  });
}
