import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

/* ------------------------------------------------------------------------ tokens */

/** 256-bit URL-safe random token. */
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Numeric one-time code with uniform distribution. */
export function randomNumericCode(digits = 8) {
  let out = '';
  for (let i = 0; i < digits; i++) out += crypto.randomInt(0, 10).toString();
  return out;
}

/**
 * Keyed hash for anything we look up by secret value (session tokens, verification tokens,
 * one-time codes, relay bearer tokens). HMAC with the APP_KEY means a database dump alone
 * cannot be used to brute-force short codes offline.
 */
export function makeHasher(appKey) {
  const key = crypto.createHmac('sha256', appKey).update('thalia-ss/token-hash/v1').digest();
  return (value) => crypto.createHmac('sha256', key).update(String(value)).digest('hex');
}

export function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/* --------------------------------------------------------------------- passwords */

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${dk.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const dk = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return crypto.timingSafeEqual(dk, expected);
}

/** Basic strength policy for admin passwords. Returns an error message or null. */
export function passwordProblem(password, { email = '', name = '' } = {}) {
  if (typeof password !== 'string' || password.length < 12) return 'Password must be at least 12 characters.';
  if (password.length > 200) return 'Password is too long.';
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3) return 'Use at least three of: lowercase, uppercase, numbers, symbols.';
  const lower = password.toLowerCase();
  const local = email.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return 'Password must not contain your email address.';
  if (/password|secret ?santa|thalia|qwerty|123456/.test(lower)) return 'Password is too easy to guess.';
  if (name && name.length >= 4 && lower.includes(name.toLowerCase())) return 'Password must not contain your name.';
  return null;
}

/* ----------------------------------------------------- server-side authenticated encryption */

/**
 * AES-256-GCM "secret box" keyed by HKDF(APP_KEY, purpose). Used for:
 *   - admin TOTP secrets at rest
 *   - relay notification capsules (never persisted; see services/relay.js)
 */
export function makeSecretBox(appKey, purpose) {
  const key = Buffer.from(crypto.hkdfSync('sha256', appKey, Buffer.alloc(0), `thalia-ss/${purpose}/v1`, 32));
  return {
    seal(obj) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ct]).toString('base64url');
    },
    open(token) {
      try {
        const buf = Buffer.from(String(token), 'base64url');
        if (buf.length < 30 || buf[0] !== 1) return null;
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(1, 13));
        decipher.setAuthTag(buf.subarray(13, 29));
        const pt = Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]);
        return JSON.parse(pt.toString('utf8'));
      } catch {
        return null;
      }
    },
  };
}

/* ------------------------------------------------------------------------- TOTP */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = str.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30s) — the format every authenticator app supports. */
export function totpAt(secretB32, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return bin.toString().padStart(6, '0');
}

/**
 * Verifies a TOTP code within ±1 step. Returns the matched step (to block replay) or null.
 */
export function verifyTotp(secretB32, code, { nowMs = Date.now(), lastStep = null } = {}) {
  if (!/^\d{6}$/.test(String(code || ''))) return null;
  const current = Math.floor(nowMs / 30_000);
  for (const step of [current - 1, current, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (timingSafeEqualStr(totpAt(secretB32, step), code)) return step;
  }
  return null;
}
