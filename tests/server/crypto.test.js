import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secureDerangement } from '../../server/services/draw.js';
import {
  generateParticipantKeyPair,
  exportPublicKey,
  sealToPublicKey,
  openSealed,
  padJson,
  unpadJson,
  wrapPrivateKeyWithSecret,
  unwrapPrivateKey,
  randomBytes,
  b64uEncode,
  utf8Encode,
  utf8Decode,
  publicKeyId,
} from '../../shared/crypto.js';
import { parseCsv, csvCell } from '../../server/lib/csv.js';
import { totpAt, verifyTotp, generateTotpSecret, makeSecretBox } from '../../server/lib/security.js';

test('derangement: nobody draws themselves and everyone is drawn exactly once (n = 2..60)', () => {
  for (let n = 2; n <= 60; n++) {
    for (let rep = 0; rep < 20; rep++) {
      const perm = secureDerangement(n);
      assert.equal(perm.length, n);
      assert.equal(new Set(perm).size, n, 'each recipient assigned exactly once');
      perm.forEach((r, g) => assert.notEqual(r, g, 'no self-assignment'));
    }
  }
});

test('derangement: two participants always swap', () => {
  for (let i = 0; i < 50; i++) assert.deepEqual(secureDerangement(2), [1, 0]);
});

test('derangement: odd counts work and distribution is not degenerate (n = 3)', () => {
  const seen = new Map();
  for (let i = 0; i < 2000; i++) {
    const k = secureDerangement(3).join(',');
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  // n=3 has exactly two derangements: [1,2,0] and [2,0,1]; both should appear roughly equally.
  assert.deepEqual([...seen.keys()].sort(), ['1,2,0', '2,0,1']);
  for (const count of seen.values()) assert.ok(count > 800, `unbalanced distribution: ${count}`);
});

test('derangement: rejects fewer than two participants', () => {
  assert.throws(() => secureDerangement(1));
  assert.throws(() => secureDerangement(0));
});

test('sealed envelopes open only with the intended private key and context', async () => {
  const alice = await generateParticipantKeyPair();
  const bob = await generateParticipantKeyPair();
  const env = await sealToPublicKey(await exportPublicKey(alice.publicKey), utf8Encode('secret'), 'ctx:1');
  assert.equal(utf8Decode(await openSealed(alice.privateKey, env, 'ctx:1')), 'secret');
  await assert.rejects(openSealed(bob.privateKey, env, 'ctx:1'), /Unable to decrypt/);
  await assert.rejects(openSealed(alice.privateKey, env, 'ctx:2'), /Unable to decrypt/, 'context is authenticated');
  const tampered = { ...env, ct: env.ct.slice(0, -2) + (env.ct.endsWith('AA') ? 'AB' : 'AA') };
  await assert.rejects(openSealed(alice.privateKey, tampered, 'ctx:1'));
  assert.equal(env.kid, await publicKeyId(await exportPublicKey(alice.publicKey)));
});

test('padding hides payload length', () => {
  const a = padJson({ name: 'Al' }, 1024);
  const b = padJson({ name: 'Bartholomew Maximilian Fitzgerald-Ramanathan' }, 1024);
  assert.equal(a.length, b.length);
  assert.deepEqual(unpadJson(b), { name: 'Bartholomew Maximilian Fitzgerald-Ramanathan' });
});

test('private-key wrapping with a 256-bit secret is authenticated and bound to its owner', async () => {
  const secret = b64uEncode(randomBytes(32));
  const kp = await generateParticipantKeyPair();
  const wrapped = await wrapPrivateKeyWithSecret(kp.privateKey, secret, 'participant:7');
  assert.equal(wrapped.kdf.name, 'HKDF');
  const unwrapped = await unwrapPrivateKey(wrapped, secret, 'participant:7');
  assert.equal(unwrapped.extractable, false, 'unwrapped key is non-extractable');
  const env = await sealToPublicKey(await exportPublicKey(kp.publicKey), utf8Encode('hi'), 'c');
  assert.equal(utf8Decode(await openSealed(unwrapped, env, 'c')), 'hi');
  await assert.rejects(unwrapPrivateKey(wrapped, b64uEncode(randomBytes(32)), 'participant:7'), /incorrect/);
  await assert.rejects(unwrapPrivateKey(wrapped, secret, 'participant:8'), /incorrect/, 'bound to owner');
  await assert.rejects(unwrapPrivateKey(wrapped, 'short', 'participant:7'));
});

test('csv parser handles quotes, CRLF and formula injection escaping', () => {
  const rows = parseCsv('name,email\r\n"Doe, Jane",jane@x.example\n"Quote ""Q""",q@x.example\n\n');
  assert.deepEqual(rows, [
    ['name', 'email'],
    ['Doe, Jane', 'jane@x.example'],
    ['Quote "Q"', 'q@x.example'],
  ]);
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1'), "'+1");
  assert.throws(() => parseCsv('"unterminated'));
});

test('TOTP matches RFC 6238 reference values and blocks replay', () => {
  // RFC 6238 test secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ), T=59s -> 94287082 (8 digits) -> last 6: 287082
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpAt(secret, 1), '287082');
  const s = generateTotpSecret();
  const code = totpAt(s, Math.floor(Date.now() / 30000));
  const step = verifyTotp(s, code);
  assert.ok(step);
  assert.equal(verifyTotp(s, code, { lastStep: step }), null, 'same code cannot be reused');
});

test('server secret box is authenticated', () => {
  const box = makeSecretBox(Buffer.alloc(32, 1), 'p');
  const sealed = box.seal({ a: 1 });
  assert.deepEqual(box.open(sealed), { a: 1 });
  assert.equal(makeSecretBox(Buffer.alloc(32, 2), 'p').open(sealed), null);
  assert.equal(makeSecretBox(Buffer.alloc(32, 1), 'other').open(sealed), null);
  assert.equal(box.open(sealed.slice(0, -3) + 'AAA'), null);
});
