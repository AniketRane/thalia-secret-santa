import crypto from 'node:crypto';
import { now } from '../db/index.js';

/**
 * A small database-backed job queue (no Redis needed).
 *  - Jobs are claimed with a compare-and-swap UPDATE, so multiple workers are safe.
 *  - `idempotency_key` is UNIQUE: enqueueing the same logical job twice is a no-op.
 *  - Failed jobs retry with exponential backoff up to `max_attempts`.
 *  - Job types can be rate limited (`minIntervalMs`): the worker spaces them out, and when a
 *    handler reports the provider is rate limiting us (`err.rateLimited`), the whole type pauses
 *    for `err.retryAfterMs` and the job is requeued WITHOUT using up an attempt.
 *  - Payloads hold ids only — never tokens, names, assignments or message contents.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class JobQueue {
  constructor({ db, log, cfg }) {
    this.db = db;
    this.log = log;
    this.cfg = cfg;
    this.handlers = new Map();
    this.workerId = `w-${crypto.randomBytes(6).toString('hex')}`;
    this.timer = null;
    this.running = false;
    this.periodic = [];
    this.limits = new Map(); // type -> { minIntervalMs, nextAt, pausedUntil }
  }

  register(type, handler, { minIntervalMs = 0 } = {}) {
    this.handlers.set(type, handler);
    this.limits.set(type, { minIntervalMs, nextAt: 0, pausedUntil: 0 });
  }

  pausedTypes(ts = Date.now()) {
    return [...this.limits].filter(([, l]) => l.pausedUntil > ts).map(([type]) => type);
  }

  /** Registers a periodic task executed by the worker loop (e.g. message digests). */
  every(intervalMs, name, fn) {
    this.periodic.push({ intervalMs, name, fn, lastRun: 0 });
  }

  async enqueue(type, payload, { idempotencyKey = null, delayMs = 0, maxAttempts = 6, trx = null } = {}) {
    const q = trx ?? this.db;
    const ts = now();
    if (idempotencyKey) {
      const existing = await q('jobs').where({ idempotency_key: idempotencyKey }).first('id');
      if (existing) return { id: existing.id, duplicate: true };
    }
    try {
      const res = await q('jobs').insert(
        {
          type,
          payload: JSON.stringify(payload),
          idempotency_key: idempotencyKey,
          status: 'pending',
          attempts: 0,
          max_attempts: maxAttempts,
          run_at: ts + delayMs,
          created_at: ts,
          updated_at: ts,
        },
        ['id'],
      );
      if (!trx) this.kick();
      const first = res[0];
      return { id: typeof first === 'object' ? first.id : first, duplicate: false };
    } catch (err) {
      if (isUniqueViolation(err)) return { id: null, duplicate: true };
      throw err;
    }
  }

  /** Schedules an immediate worker pass (in-process worker only). */
  kick() {
    if (this.timer && !this.running) setImmediate(() => this.tick().catch(() => {}));
  }

  async claimNext() {
    const ts = now();
    const staleBefore = ts - 10 * 60_000; // reclaim jobs whose worker died mid-run
    const paused = this.pausedTypes();
    const candidates = await this.db('jobs')
      .where((outer) =>
        outer
          .where((b) => b.where('status', 'pending').andWhere('run_at', '<=', ts))
          .orWhere((b) => b.where('status', 'running').andWhere('locked_at', '<', staleBefore)),
      )
      .modify((q) => {
        if (paused.length) q.whereNotIn('type', paused);
      })
      .orderBy('run_at', 'asc')
      .limit(5)
      .select('id', 'status', 'locked_at');
    for (const c of candidates) {
      const claimed = await this.db('jobs')
        .where({ id: c.id, status: c.status })
        .andWhere((b) => (c.locked_at === null ? b.whereNull('locked_at') : b.where('locked_at', c.locked_at)))
        .update({ status: 'running', locked_at: ts, locked_by: this.workerId, updated_at: ts });
      if (claimed) return this.db('jobs').where({ id: c.id }).first();
    }
    return null;
  }

  async runJob(job) {
    const handler = this.handlers.get(job.type);
    const attempts = job.attempts + 1;
    const limit = this.limits.get(job.type);
    if (limit?.minIntervalMs) {
      // Space out rate-limited job types (e.g. at most N emails per second).
      const wait = limit.nextAt - Date.now();
      if (wait > 0) await sleep(wait);
      limit.nextAt = Date.now() + limit.minIntervalMs;
    }
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      await handler(JSON.parse(job.payload), { attempts, maxAttempts: job.max_attempts });
      await this.db('jobs').where({ id: job.id }).update({ status: 'done', attempts, locked_at: null, updated_at: now() });
    } catch (err) {
      if (err?.rateLimited) {
        // The provider asked us to slow down: pause this job type and retry later, without
        // counting this as a failed attempt.
        const delay = Math.max(1000, Number(err.retryAfterMs) || 5000);
        if (limit) limit.pausedUntil = Date.now() + delay;
        await this.db('jobs')
          .where({ id: job.id })
          .update({ status: 'pending', run_at: now() + delay, locked_at: null, last_error: 'rate_limited', updated_at: now() });
        this.log?.warn({ jobId: job.id, type: job.type, retryInMs: delay }, 'job deferred: provider rate limit');
        return;
      }
      const permanent = err?.permanent === true || attempts >= job.max_attempts;
      const backoff = Math.min(60 * 60_000, 30_000 * 4 ** (attempts - 1));
      await this.db('jobs')
        .where({ id: job.id })
        .update({
          status: permanent ? 'failed' : 'pending',
          attempts,
          run_at: now() + backoff,
          locked_at: null,
          last_error: String(err?.code || err?.message || 'error').slice(0, 250),
          updated_at: now(),
        });
      this.log?.warn({ jobId: job.id, type: job.type, attempts, permanent, code: err?.code }, 'job failed');
    }
  }

  async runPeriodic(force = false) {
    const ts = Date.now();
    for (const p of this.periodic) {
      if (force || ts - p.lastRun >= p.intervalMs) {
        p.lastRun = ts;
        try {
          await p.fn();
        } catch (err) {
          this.log?.error({ task: p.name, err }, 'periodic task failed');
        }
      }
    }
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runPeriodic();
      for (let i = 0; i < 50; i++) {
        const job = await this.claimNext();
        if (!job) break;
        await this.runJob(job);
      }
    } finally {
      this.running = false;
    }
  }

  /** Processes every currently-due job (used by tests and `QUEUE_CONNECTION=sync`). */
  async drain({ includeDelayed = false } = {}) {
    for (let i = 0; i < 500; i++) {
      if (includeDelayed) await this.db('jobs').where({ status: 'pending' }).update({ run_at: 0 });
      const job = await this.claimNext();
      if (!job) return;
      await this.runJob(job);
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log?.error({ err }, 'worker tick failed'));
    }, this.cfg.queue.pollIntervalMs);
    this.timer.unref?.();
    this.log?.info({ worker: this.workerId }, 'job worker started');
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export function isUniqueViolation(err) {
  const code = err?.code;
  return (
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    code === 'ER_DUP_ENTRY' ||
    code === '23505' ||
    /UNIQUE constraint failed/i.test(err?.message || '')
  );
}
