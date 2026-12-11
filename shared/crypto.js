/**
 * Thalia Secret Santa — shared cryptography.
 *
 * This module runs unchanged in the browser and in Node.js (>= 20). It uses ONLY the
 * standard Web Crypto API (globalThis.crypto). No custom primitives are implemented here;
 * we only compose well-established ones:
 *
 *   - Participant key pairs:  ECDH on NIST P-256
 *   - Sealed boxes (ECIES):   ephemeral ECDH P-256 -> HKDF-SHA-256 -> AES-256-GCM
 *   - Private key wrapping:   a 256-bit per-participant secret held by the server (outside the
 *                             database) -> HKDF-SHA-256 -> AES-256-GCM
 *   - Thread (message) keys:  random AES-256-GCM keys
 *
 * Every ciphertext is bound to its purpose with AES-GCM additional authenticated data (AAD),
 * so a ciphertext copied from one record/context cannot be replayed into another.
 */

export const SUITE = 'ECDH-P256+HKDF-SHA256+A256GCM';
export const ENVELOPE_VERSION = 1;
export const KEY_WRAP_VERSION = 1;

const te = new TextEncoder();
const td = new TextDecoder();

function subtle() {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new Error('Web Crypto API is not available in this environment');
  return c.subtle;
}

/* ----------------------------------------------------------------------------- encoding */

export function randomBytes(length) {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function utf8Encode(str) {
  return te.encode(str);
}

export function utf8Decode(bytes) {
  return td.decode(bytes);
}

export function b64uEncode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) {
    throw new Error('Invalid base64url input');
  }
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* -------------------------------------------------------------------------- padding */

/**
 * Pads JSON to a multiple of `blockSize` bytes (ISO/IEC 7816-4 style: 0x80 then zeros),
 * so ciphertext length does not reveal e.g. the length of a recipient's name.
 */
export function padJson(value, blockSize = 1024) {
  const body = te.encode(JSON.stringify(value));
  const total = Math.ceil((body.length + 1) / blockSize) * blockSize;
  const out = new Uint8Array(total);
  out.set(body, 0);
  out[body.length] = 0x80;
  return out;
}

export function unpadJson(bytes) {
  let end = bytes.length - 1;
  while (end >= 0 && bytes[end] === 0) end--;
  if (end < 0 || bytes[end] !== 0x80) throw new Error('Invalid padding');
  return JSON.parse(td.decode(bytes.subarray(0, end)));
}

/* ------------------------------------------------------------------ participant keys */

export async function generateParticipantKeyPair() {
  return subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
}

export async function exportPublicKey(publicKey) {
  return b64uEncode(new Uint8Array(await subtle().exportKey('spki', publicKey)));
}

/** Imports (and thereby validates) a base64url SPKI P-256 public key. */
export async function importPublicKey(spkiB64u) {
  return subtle().importKey('spki', b64uDecode(spkiB64u), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
}

/** Short, stable identifier for a public key (first 16 bytes of SHA-256 over SPKI). */
export async function publicKeyId(spkiB64u) {
  const digest = new Uint8Array(await subtle().digest('SHA-256', b64uDecode(spkiB64u)));
  return toHex(digest.subarray(0, 16));
}

async function deriveSecretWrappingKey(secretB64u, salt) {
  const secret = b64uDecode(secretB64u);
  if (secret.length !== 32) throw new Error('Invalid key secret');
  const base = await subtle().importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  secret.fill(0);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(`thalia-ss/privkey-wrap/v${KEY_WRAP_VERSION}`) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts a participant's private key under a random 256-bit secret (base64url) — in this app,
 * a per-participant secret the server derives from APP_KEY, which is never stored in the database.
 */
export async function wrapPrivateKeyWithSecret(privateKey, secretB64u, context) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await deriveSecretWrappingKey(secretB64u, salt);
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', privateKey));
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(`thalia-ss/privkey/v${KEY_WRAP_VERSION}/${context}`) },
    wrappingKey,
    pkcs8,
  );
  pkcs8.fill(0);
  return {
    v: KEY_WRAP_VERSION,
    kdf: { name: 'HKDF', hash: 'SHA-256', salt: b64uEncode(salt) },
    alg: 'A256GCM',
    iv: b64uEncode(iv),
    ct: b64uEncode(new Uint8Array(ct)),
  };
}

/** Decrypts a wrapped private key with its secret. Returns a NON-extractable ECDH private CryptoKey. */
export async function unwrapPrivateKey(wrapped, secretB64u, context) {
  if (!wrapped || wrapped.v !== KEY_WRAP_VERSION || wrapped.kdf?.name !== 'HKDF') {
    throw new Error('Unsupported key format');
  }
  const wrappingKey = await deriveSecretWrappingKey(secretB64u, b64uDecode(wrapped.kdf.salt));
  let pkcs8;
  try {
    pkcs8 = new Uint8Array(
      await subtle().decrypt(
        { name: 'AES-GCM', iv: b64uDecode(wrapped.iv), additionalData: te.encode(`thalia-ss/privkey/v${wrapped.v}/${context}`) },
        wrappingKey,
        b64uDecode(wrapped.ct),
      ),
    );
  } catch {
    throw new Error('Key secret is incorrect');
  }
  try {
    return await subtle().importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } finally {
    pkcs8.fill(0);
  }
}

/* ---------------------------------------------------------------- sealed boxes (ECIES) */

async function deriveSealKey(privateKey, publicKey, salt, context, usage) {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const hkdfKey = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(`thalia-ss/seal/v${ENVELOPE_VERSION}/${context}`) },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

/**
 * Encrypts `plaintext` (Uint8Array) so that only the holder of the private key matching
 * `recipientPublicKeyB64u` can read it. `context` is authenticated and must match on open.
 */
export async function sealToPublicKey(recipientPublicKeyB64u, plaintext, context) {
  const recipient = await importPublicKey(recipientPublicKeyB64u);
  const ephemeral = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const epk = await exportPublicKey(ephemeral.publicKey);
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const key = await deriveSealKey(ephemeral.privateKey, recipient, salt, context, 'encrypt');
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(`${context}|${epk}`) },
    key,
    plaintext,
  );
  return {
    v: ENVELOPE_VERSION,
    suite: SUITE,
    kid: await publicKeyId(recipientPublicKeyB64u),
    epk,
    salt: b64uEncode(salt),
    iv: b64uEncode(iv),
    ct: b64uEncode(new Uint8Array(ct)),
  };
}

export async function openSealed(privateKey, envelope, context) {
  if (!envelope || envelope.v !== ENVELOPE_VERSION || envelope.suite !== SUITE) {
    throw new Error('Unsupported envelope');
  }
  const epk = await importPublicKey(envelope.epk);
  const key = await deriveSealKey(privateKey, epk, b64uDecode(envelope.salt), context, 'decrypt');
  try {
    return new Uint8Array(
      await subtle().decrypt(
        { name: 'AES-GCM', iv: b64uDecode(envelope.iv), additionalData: te.encode(`${context}|${envelope.epk}`) },
        key,
        b64uDecode(envelope.ct),
      ),
    );
  } catch {
    throw new Error('Unable to decrypt: wrong key or tampered data');
  }
}

/* --------------------------------------------------------------- symmetric thread keys */

export function generateThreadKeyB64u() {
  return b64uEncode(randomBytes(32));
}

export async function importThreadKey(keyB64u) {
  return subtle().importKey('raw', b64uDecode(keyB64u), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptWithKey(key, plaintext, aad) {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, plaintext);
  return { iv: b64uEncode(iv), ct: b64uEncode(new Uint8Array(ct)) };
}

export async function decryptWithKey(key, { iv, ct }, aad) {
  try {
    return new Uint8Array(
      await subtle().decrypt({ name: 'AES-GCM', iv: b64uDecode(iv), additionalData: te.encode(aad) }, key, b64uDecode(ct)),
    );
  } catch {
    throw new Error('Unable to decrypt: wrong key or tampered data');
  }
}

/* --------------------------------------------------------------------- AAD contexts */
// Centralised so client and server can never drift apart.

export const contexts = {
  privateKey: (participantId) => `participant:${participantId}`,
  assignment: (eventId, participantId, generation) => `assignment:${eventId}:${participantId}:${generation}`,
  wishlistSelf: (participantId) => `wishlist-self:${participantId}`,
  message: (threadId, side) => `thalia-ss/msg/v1/${threadId}/${side}`,
  profile: (threadId) => `thalia-ss/profile/v1/${threadId}`,
};
