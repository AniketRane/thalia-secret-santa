import 'dotenv/config';

function str(name, fallback = undefined) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function int(name, fallback) {
  const v = str(name);
  if (v === undefined) return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}

function bool(name, fallback) {
  const v = str(name);
  if (v === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

/**
 * Builds the runtime configuration. `overrides` is used by tests and CLI tools.
 * Secrets are never logged; see redaction in server/lib/logger.js.
 */
export function loadConfig(overrides = {}) {
  const env = overrides.env ?? str('APP_ENV', str('NODE_ENV', 'development'));
  const isProd = env === 'production';

  const cfg = {
    env,
    isProd,
    isTest: env === 'test',
    appName: 'Thalia Secret Santa',
    appUrl: (str('APP_URL', 'http://localhost:3000') || '').replace(/\/+$/, ''),
    appKey: str('APP_KEY'),
    host: str('HOST', '127.0.0.1'),
    port: int('PORT', 3000),
    trustProxy: bool('TRUST_PROXY', false),
    organisationName: str('ORGANISATION_NAME', 'Thalia Technologies Pvt. Ltd.'),
    timezone: str('EVENT_TIMEZONE', 'Asia/Kolkata'),
    db: {
      client: str('DB_CONNECTION', 'sqlite'),
      filename: str('DB_DATABASE_FILE', './storage/secret-santa.sqlite'),
      host: str('DB_HOST', '127.0.0.1'),
      port: int('DB_PORT', undefined),
      database: str('DB_DATABASE', 'secret_santa'),
      user: str('DB_USERNAME', 'root'),
      password: str('DB_PASSWORD', ''),
      ssl: bool('DB_SSL', false),
    },
    email: {
      driver: str('MAIL_DRIVER', isProd ? 'resend' : 'log'),
      resendApiKey: str('RESEND_API_KEY'),
      resendBaseUrl: str('RESEND_BASE_URL', 'https://api.resend.com'),
      fromEmail: str('SECRET_SANTA_FROM_EMAIL'),
      fromName: str('SECRET_SANTA_FROM_NAME', 'Thalia Secret Santa'),
      replyTo: str('SECRET_SANTA_REPLY_TO'),
      // Maximum emails sent per second (Resend's default account limit is 2). 0 = no throttle.
      ratePerSecond: int('MAIL_RATE_PER_SECOND', 2),
    },
    queue: {
      connection: str('QUEUE_CONNECTION', 'database'),
      runWorkerInProcess: bool('RUN_WORKER_IN_PROCESS', true),
      pollIntervalMs: int('QUEUE_POLL_INTERVAL_MS', 2000),
    },
    sessions: {
      participantTtlHours: int('PARTICIPANT_SESSION_TTL_HOURS', 24 * 30),
      adminTtlHours: int('ADMIN_SESSION_TTL_HOURS', 12),
      secureCookies: bool('SESSION_SECURE_COOKIE', isProd),
    },
    tokens: {
      inviteTtlHours: int('INVITE_TOKEN_TTL_HOURS', 72),
      signinTtlMinutes: int('SIGNIN_TOKEN_TTL_MINUTES', 15),
      maxCodeAttempts: int('SIGNIN_MAX_CODE_ATTEMPTS', 5),
      passwordResetTtlMinutes: int('ADMIN_RESET_TTL_MINUTES', 30),
    },
    reminders: {
      cooldownHours: int('REMINDER_COOLDOWN_HOURS', 12),
      inviteResendCooldownSeconds: int('INVITE_RESEND_COOLDOWN_SECONDS', 120),
    },
    messaging: {
      notifyIntervalMinutes: int('MESSAGE_NOTIFY_INTERVAL_MINUTES', 10),
      maxMessageChars: 1000,
    },
    crypto: {
      keyVersion: int('CRYPTO_KEY_VERSION', 1),
    },
    ...overrides,
  };

  validate(cfg);
  return cfg;
}

function validate(cfg) {
  const problems = [];
  if (!cfg.appKey) problems.push('APP_KEY is required (run `npm run key:generate`).');
  else {
    const raw = Buffer.from(cfg.appKey.replace(/^base64:/, ''), 'base64');
    if (raw.length < 32) problems.push('APP_KEY must be at least 32 random bytes, base64 encoded.');
  }
  if (cfg.isProd) {
    if (cfg.email.driver !== 'resend') problems.push('MAIL_DRIVER must be "resend" in production.');
    if (!cfg.email.resendApiKey) problems.push('RESEND_API_KEY is required in production.');
    if (!cfg.email.fromEmail) problems.push('SECRET_SANTA_FROM_EMAIL is required in production.');
    if (!cfg.appUrl.startsWith('https://')) problems.push('APP_URL must use https:// in production.');
    if (!cfg.sessions.secureCookies) problems.push('SESSION_SECURE_COOKIE must be true in production.');
  }
  if (!['resend', 'log', 'test'].includes(cfg.email.driver)) problems.push('MAIL_DRIVER must be resend, log or test.');
  if (cfg.queue.connection !== 'database') problems.push('QUEUE_CONNECTION must be "database" (the built-in database-backed queue).');
  if (problems.length) {
    const err = new Error(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    err.code = 'CONFIG_INVALID';
    throw err;
  }
}

export function appKeyBytes(cfg) {
  return Buffer.from(cfg.appKey.replace(/^base64:/, ''), 'base64');
}
