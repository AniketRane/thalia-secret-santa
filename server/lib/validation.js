import { badRequest } from './errors.js';

// Pragmatic email check: one @, no spaces/control chars, dotted domain, sane lengths.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * Canonical email form used for uniqueness and lookups: trimmed + lower-cased.
 * (We do not strip "+tags" or dots; corporate mail servers treat those as distinct mailboxes.)
 */
export function normalizeEmail(input) {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  if (email.split('@')[0].length > 64) return null;
  return email;
}

/** Collapses whitespace and strips control characters. Returns null when empty/too long. */
export function cleanName(input, max = 120) {
  if (typeof input !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const name = input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name || name.length > max) return null;
  return name;
}

export function cleanText(input, max) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') throw badRequest('Invalid text value.');
  // eslint-disable-next-line no-control-regex
  const text = input.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (text.length > max) throw badRequest(`Text must be at most ${max} characters.`);
  return text || null;
}

export function requireEmail(input) {
  const email = normalizeEmail(input);
  if (!email) throw badRequest('Please enter a valid email address.');
  return email;
}

export function requireName(input) {
  const name = cleanName(input);
  if (!name) throw badRequest('Please enter a name (up to 120 characters).');
  return name;
}

/** Parses an ISO date string (or null) into epoch ms. */
export function parseDate(input, field) {
  if (input === null || input === undefined || input === '') return null;
  const ms = Date.parse(input);
  if (!Number.isFinite(ms)) throw badRequest(`${field} is not a valid date.`);
  return ms;
}

export function parseId(input) {
  const n = Number(input);
  if (!Number.isSafeInteger(n) || n <= 0) throw badRequest('Invalid identifier.');
  return n;
}

/* --------------------------------------------------------------- JSON schema helpers */
// Used with Fastify route schemas. additionalProperties:false prevents mass assignment.

export const S = {
  obj: (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required }),
  str: (maxLength = 500, extra = {}) => ({ type: 'string', maxLength, ...extra }),
  nullableStr: (maxLength = 500) => ({ type: ['string', 'null'], maxLength }),
  int: (extra = {}) => ({ type: 'integer', ...extra }),
  nullableInt: (extra = {}) => ({ type: ['integer', 'null'], ...extra }),
  bool: () => ({ type: 'boolean' }),
  b64u: (maxLength) => ({ type: 'string', maxLength, pattern: '^[A-Za-z0-9_-]+$' }),
  idParams: (...names) => ({
    type: 'object',
    properties: Object.fromEntries(names.map((n) => [n, { type: 'string', pattern: '^[0-9]{1,10}$' }])),
    required: names,
  }),
};
