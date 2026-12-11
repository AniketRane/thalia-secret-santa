import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Fastify, { LogController } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';

import { loadConfig, appKeyBytes } from './config.js';
import { createDb, now } from './db/index.js';
import { loggerOptions } from './lib/logger.js';
import { makeHasher } from './lib/security.js';
import { JobQueue } from './services/jobs.js';
import { createMailer } from './services/email/mailer.js';
import { createEmailService } from './services/email/index.js';
import { createRelayService } from './services/relay.js';
import { makeKeyService } from './services/keys.js';
import { registerAuth } from './plugins/auth.js';
import publicRoutes from './routes/public.js';
import participantRoutes from './routes/participant.js';
import adminAuthRoutes from './routes/admin-auth.js';
import adminEventRoutes from './routes/admin-events.js';
import adminParticipantRoutes from './routes/admin-participants.js';
import devRoutes from './routes/dev.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(here, '..', 'dist');

export async function buildApp({ cfg = loadConfig(), db, mailer } = {}) {
  const ownsDb = !db;
  db ??= createDb(cfg.db);

  const app = Fastify({
    logger: loggerOptions(cfg),
    trustProxy: cfg.trustProxy,
    bodyLimit: 1024 * 1024,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => crypto.randomUUID(),
    // Reject (rather than silently strip) unknown properties: defence against mass assignment.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array', useDefaults: true } },
  });

  app.decorate('cfg', cfg);
  app.decorate('db', db);
  app.decorate('hasher', makeHasher(appKeyBytes(cfg)));

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        ...(cfg.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    frameguard: false, // frame-ancestors in the CSP covers this (and allows same-origin email previews)
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
    hsts: cfg.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (request, context) => {
      const err = new Error(`Too many requests. Please try again in ${Math.ceil(context.ttl / 1000)} seconds.`);
      err.statusCode = 429;
      err.code = 'rate_limited';
      err.expose = true;
      return err;
    },
  });

  // Services
  const jobs = new JobQueue({ db, log: app.log, cfg });
  mailer ??= createMailer(cfg, db);
  const email = createEmailService({ db, cfg, mailer, jobs, hasher: app.hasher, log: app.log });
  const relay = createRelayService({ db, cfg, hasher: app.hasher, email, jobs, log: app.log });
  app.decorate('jobs', jobs);
  app.decorate('mailer', mailer);
  app.decorate('email', email);
  app.decorate('relay', relay);
  app.decorate('keys', makeKeyService({ db, cfg }));

  jobs.every(60 * 60_000, 'cleanup', async () => {
    const ts = now();
    await db('sessions').where('expires_at', '<', ts).delete();
    await db('verification_tokens').where('expires_at', '<', ts - 7 * 86400_000).delete();
    await db('admin_password_resets').where('expires_at', '<', ts - 7 * 86400_000).delete();
    await db('jobs').where({ status: 'done' }).andWhere('updated_at', '<', ts - 14 * 86400_000).delete();
    await db('dev_mailbox').where('created_at', '<', ts - 7 * 86400_000).delete();
  });

  registerAuth(app);

  // Minimal, privacy-preserving access log: route pattern only (no raw URL, IP, headers or body).
  app.addHook('onResponse', async (request, reply) => {
    if (!cfg.isTest) {
      request.log.info(
        { method: request.method, route: request.routeOptions?.url ?? 'unmatched', status: reply.statusCode, ms: Math.round(reply.elapsedTime) },
        'request',
      );
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/api/')) {
      if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
      reply.header('X-Robots-Tag', 'noindex');
    }
    return payload;
  });

  app.setErrorHandler((err, request, reply) => {
    if (err.validation) {
      return reply.code(400).send({ error: { code: 'validation', message: 'Some of the information sent was invalid. Please check and try again.' } });
    }
    if (err.statusCode === 429) {
      return reply.code(429).send({ error: { code: 'rate_limited', message: err.message } });
    }
    if (err.expose) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      const messages = { 413: 'That upload is too large.', 415: 'Unsupported content type.' };
      return reply.code(err.statusCode).send({ error: { code: 'bad_request', message: messages[err.statusCode] ?? 'The request could not be processed.' } });
    }
    request.log.error({ err, route: request.routeOptions?.url }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.' } });
  });

  await app.register(publicRoutes);
  await app.register(participantRoutes);
  await app.register(adminAuthRoutes);
  await app.register(adminEventRoutes);
  await app.register(adminParticipantRoutes);
  if (!cfg.isProd && cfg.email.driver === 'log') await app.register(devRoutes);

  // Single-page app (production build) with history-API fallback.
  const hasDist = fs.existsSync(path.join(DIST, 'index.html'));
  if (hasDist) {
    await app.register(fastifyStatic, {
      root: DIST,
      wildcard: false,
      index: false,
      setHeaders(res, filePath) {
        if (!filePath.includes(`${path.sep}assets${path.sep}`)) return;
        const value = 'public, max-age=31536000, immutable';
        if (typeof res.setHeader === 'function') res.setHeader('Cache-Control', value);
        else res.header('Cache-Control', value);
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/') || !['GET', 'HEAD'].includes(request.method) || !hasDist) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } });
    }
    reply.header('Cache-Control', 'no-cache');
    return reply.sendFile('index.html');
  });

  app.addHook('onClose', async () => {
    jobs.stop();
    if (ownsDb) await db.destroy();
  });

  return app;
}
