import crypto from 'node:crypto';
import { loadConfig } from '../../server/config.js';
import { buildApp } from '../../server/app.js';
import { createDb } from '../../server/db/index.js';
import { hashPassword } from '../../server/lib/security.js';
import { testMailer } from '../../server/services/email/mailer.js';
import {
  unwrapPrivateKey,
  openSealed,
  unpadJson,
  contexts,
  importThreadKey,
  encryptWithKey,
  decryptWithKey,
  utf8Encode,
  utf8Decode,
  padJson,
} from '../../shared/crypto.js';

export const ADMIN_PASSWORD = 'Correct-Horse-Battery-9';

export function testConfig(extra = {}) {
  return loadConfig({
    env: 'test',
    appUrl: 'http://localhost:3000',
    appKey: crypto.randomBytes(32).toString('base64'),
    // Default: in-memory SQLite. Set TEST_DB_CONNECTION=mysql|pgsql (+ DB_* vars) to run against a real server.
    db: process.env.TEST_DB_CONNECTION
      ? {
          client: process.env.TEST_DB_CONNECTION,
          host: process.env.DB_HOST || '127.0.0.1',
          port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
          database: process.env.TEST_DB_DATABASE || 'secret_santa_test',
          user: process.env.DB_USERNAME || 'root',
          password: process.env.DB_PASSWORD || '',
          ssl: false,
        }
      : { client: 'sqlite', filename: ':memory:' },
    email: { driver: 'test', fromEmail: 'santa@test.example', fromName: 'Thalia Secret Santa' },
    ...extra,
  });
}

export async function setup(extra = {}) {
  const cfg = testConfig(extra);
  const db = createDb(cfg.db);
  if (cfg.db.client !== 'sqlite') await db.migrate.rollback(undefined, true); // fresh schema per suite
  await db.migrate.latest();
  const mailer = testMailer();
  const app = await buildApp({ cfg, db, mailer });
  await app.ready();
  const ctx = {
    app,
    db,
    cfg,
    mailer,
    async close() {
      await app.close();
      await db.destroy();
    },
    client: () => new Client(app),
    drain: (opts) => app.jobs.drain(opts),
  };
  return ctx;
}

/** Minimal browser-like client: cookie jar + CSRF header. */
export class Client {
  constructor(app) {
    this.app = app;
    this.cookies = {};
  }

  cookieHeader() {
    return Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  absorb(res) {
    const set = res.headers['set-cookie'];
    for (const c of [].concat(set || [])) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (!value || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) delete this.cookies[name];
      else this.cookies[name] = value;
    }
  }

  async init() {
    if (!this.cookies.tss_csrf) await this.req('GET', '/api/config');
    return this;
  }

  async req(method, url, body, { headers = {} } = {}) {
    const res = await this.app.inject({
      method,
      url,
      headers: {
        cookie: this.cookieHeader(),
        ...(this.cookies.tss_csrf ? { 'x-csrf-token': this.cookies.tss_csrf } : {}),
        ...headers,
      },
      ...(body !== undefined ? { payload: body } : {}),
    });
    this.absorb(res);
    let json = null;
    try {
      json = res.json();
    } catch {
      /* not JSON */
    }
    return { status: res.statusCode, json, body: res.body, headers: res.headers };
  }

  get(url) {
    return this.req('GET', url);
  }
  post(url, body = {}) {
    return this.req('POST', url, body);
  }
  patch(url, body = {}) {
    return this.req('PATCH', url, body);
  }
  put(url, body = {}) {
    return this.req('PUT', url, body);
  }
}

/* -------------------------------------------------------------------------- admin */

export async function createAdmin(db, { email = 'organiser@test.example', name = 'Olivia Organiser' } = {}) {
  const [row] = await db('admins').insert(
    { email, name, password_hash: await hashPassword(ADMIN_PASSWORD), created_at: Date.now(), updated_at: Date.now() },
    ['id'],
  );
  return typeof row === 'object' ? row.id : row;
}

export async function adminClient(ctx, opts) {
  const email = opts?.email ?? 'organiser@test.example';
  if (!(await ctx.db('admins').where({ email }).first())) await createAdmin(ctx.db, { email });
  const c = await ctx.client().init();
  const res = await c.post('/api/admin/auth/login', { email, password: ADMIN_PASSWORD });
  if (res.status !== 200) throw new Error(`admin login failed: ${res.status} ${res.body}`);
  return c;
}

export async function createEvent(admin, body = {}) {
  const res = await admin.post('/api/admin/events', { title: 'Test Santa', ...body });
  if (res.status !== 200) throw new Error(`create event failed: ${res.body}`);
  return res.json.event;
}

/* ---------------------------------------------------------------------- mail utils */

export function lastMailTo(mailer, to) {
  return [...mailer.outbox].reverse().find((m) => m.to === to);
}

export function extractToken(mail, path) {
  const re = new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`);
  const m = mail?.text.match(re);
  return m ? decodeURIComponent(m[1]) : null;
}

export function extractCode(mail) {
  return mail?.text.match(/sign-in code: (\d{8})/)?.[1] ?? null;
}

/* ---------------------------------------------------------- simulated participant */

/**
 * A participant using the real client-side crypto (the same module the browser uses).
 */
export class Participant {
  constructor(ctx, { name, email }) {
    this.ctx = ctx;
    this.name = name;
    this.email = email;
    this.http = ctx.client();
  }

  async acceptInvite() {
    await this.http.init();
    await this.ctx.drain();
    const mail = lastMailTo(this.ctx.mailer, this.email);
    const token = extractToken(mail, '/verify');
    if (!token) throw new Error(`no invitation for ${this.email}`);
    const res = await this.http.post('/api/auth/invite/verify', { token });
    if (res.status !== 200) throw new Error(`verify failed: ${res.body}`);
    await this.ctx.drain(); // deliver the "you're in" confirmation so tests start from a clean outbox
    const me = await this.http.get('/api/me');
    this.id = me.json.participant.id;
    this.eventId = me.json.event.id;
    return this;
  }

  /** Does what the browser does: unwrap the server-created key with the session's secret. */
  async loadKey() {
    const me = await this.http.get('/api/me');
    const k = me.json.key;
    if (!k) throw new Error('no key on /api/me');
    this.privateKey = await unwrapPrivateKey(k.wrappedPrivateKey, k.wrapSecret, contexts.privateKey(this.id));
    return this;
  }

  async join() {
    await this.acceptInvite();
    await this.loadKey();
    return this;
  }

  async fetchAssignment() {
    const res = await this.http.get('/api/me/assignment');
    if (res.status !== 200) throw new Error(`assignment fetch failed: ${res.status} ${res.body}`);
    this.rawAssignment = res.json;
    const { eventId, participantId, generation, envelope } = res.json;
    const bytes = await openSealed(this.privateKey, envelope, contexts.assignment(eventId, participantId, generation));
    this.assignment = unpadJson(bytes);
    return this.assignment;
  }

  thread(role) {
    return role === 'giving' ? this.assignment.giving : this.assignment.receiving;
  }

  async send(role, text) {
    const t = this.thread(role);
    const key = await importThreadKey(t.key);
    const side = role === 'giving' ? 'santa' : 'recipient';
    const enc = await encryptWithKey(key, padJson({ text, sentAt: new Date().toISOString() }, 64), contexts.message(t.threadId, side));
    return this.http.post('/api/relay/send', { threadId: t.threadId, token: t.token, capsule: t.capsule, iv: enc.iv, ciphertext: enc.ct });
  }

  async readThread(role) {
    const t = this.thread(role);
    const res = await this.http.post('/api/relay/thread', { threadId: t.threadId, token: t.token });
    if (res.status !== 200) return { status: res.status };
    const key = await importThreadKey(t.key);
    const mySide = res.json.side;
    const other = mySide === 'santa' ? 'recipient' : 'santa';
    const messages = [];
    for (const m of res.json.messages) {
      const side = m.mine ? mySide : other;
      const pt = await decryptWithKey(key, { iv: m.iv, ct: m.ciphertext }, contexts.message(t.threadId, side));
      messages.push({ ...m, text: unpadJson(pt).text });
    }
    return { status: 200, side: mySide, messages, raw: res.json };
  }
}

export { utf8Encode, utf8Decode };

/** Sets up an open event with `names.length` joined participants. */
export async function eventWithParticipants(ctx, names, { join = true } = {}) {
  const admin = await adminClient(ctx);
  const event = await createEvent(admin);
  const people = [];
  for (const name of names) {
    const email = `${name.toLowerCase().replace(/\s+/g, '.')}@test.example`;
    const res = await admin.post(`/api/admin/events/${event.id}/participants`, { name, email });
    if (res.status !== 200) throw new Error(res.body);
    people.push(new Participant(ctx, { name, email }));
  }
  const opened = await admin.post(`/api/admin/events/${event.id}/open`);
  if (opened.status !== 200) throw new Error(opened.body);
  if (join) for (const p of people) await p.join();
  return { admin, event, people };
}

export async function runDraw(admin, event) {
  return admin.post(`/api/admin/events/${event.id}/draw`, { confirm: event.title });
}
