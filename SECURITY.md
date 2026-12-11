# Thalia Secret Santa — Security & Privacy Model

The core promise: **an organiser (admin) can run the exchange, monitor participation and send
reminders, but cannot discover who drew whom, read messages, or read wishlists. Neither can anyone
who gets hold of the database (a dump, a backup, a SQL console).**

This document explains how that is enforced, what it does *not* protect against, and the
operational assumptions behind it. It tries to be precise rather than reassuring.

> **Design choice: convenience over end-to-end secrecy.** Participants have no recovery codes
> and are not tied to one browser: signing in with their work email is enough, on any device.
> The price is that the **server can open participant keys** using `APP_KEY`, a secret that lives
> in the server environment and never in the database. So the database alone is useless to an
> attacker, but **someone with both the database and `APP_KEY` (in practice, a server operator)
> could decrypt assignments, messages and wishlists.** Section 7 covers this.

---

## 1. Threat model

| Actor | Goal we defend against | Protected? |
|---|---|---|
| **Admin using the app** (UI, API, exports, audit log, email log) | Learn any giver→recipient pair, read messages or wishlists | **Yes.** No endpoint returns this data to an admin session. |
| **Participant** | Learn someone else's assignment, read others' messages, message arbitrary people | **Yes.** Server-side authorisation + cryptography (see §3–§5). |
| **Database reader** (dump, backup, read-only access, SQL console) | Reconstruct the mapping, read messages or wishlists | **Yes for contents and the mapping** (ciphertext only, no mapping table). **Partially for metadata**: see timing side channels in §8. |
| **Someone with the database AND `APP_KEY`** (e.g. a server operator, or a stolen server image including its environment) | Same as above | **No.** They can derive each participant's key secret and decrypt everything. |
| **Someone who can read a participant's email inbox** | See that participant's assignment | **No.** Email sign-in is the only factor. |
| **Someone controlling the production server** | Observe or alter the draw, read data | **No.** See §7. |
| **Network attacker** | Read or tamper with traffic | Yes, assuming HTTPS (enforced in production config; HSTS enabled). |

---

## 2. What each role can see

**Admins can see:** event settings; participant names and emails; per-participant operational
status (invited / email verified / has drawn / yet to draw / removed); invitation delivery status;
aggregate counts; the number of reported messages by reason; their own audit log; the operational
email delivery log (invitations, reminders, announcements, draw-ready emails).

**Admins cannot see:** any assignment; any recipient name in any participant's context; any thread
id, message, message count or message timing; any wishlist; sign-in codes, tokens or key secrets;
relay notification emails (these are excluded from the admin delivery log, because their timing
could reveal who is talking to whom).

**Database readers (without `APP_KEY`) can see:** everything an admin can, plus opaque ciphertexts,
wrapped keys, token hashes, and the timing metadata described in §8. They **cannot** see plaintext
assignments, messages or wishlists, and there is **no table linking a giver to a recipient**, not
even in encrypted form.

---

## 3. How assignments are protected

### Participant keys (automatic)
1. When a participant verifies their email, or at the latest when the draw runs, the server generates
   an **ECDH P-256 key pair** for them.
2. The private key is encrypted (**AES-256-GCM**, key from **HKDF-SHA-256**, random salt; AAD binds it
   to `participant:<id>`) under a per-participant 256-bit **key secret**:
   `secret = HMAC-SHA-256(HKDF(APP_KEY, "participant-key-wrap"), "participant:<id>")`.
3. The database stores the **public key** and the **wrapped private key**. The secret is **never
   stored**: it is recomputed on demand from `APP_KEY`.
4. When the participant is signed in, `GET /api/me` returns their wrapped key and secret, **only
   to their own session**. The browser unwraps the key into a non-extractable `CryptoKey` held in
   memory for that tab, and decrypts the assignment locally. Nothing is stored on the device, so any
   browser works after sign-in.
5. `/api/me` has no parameter to request anyone else's data, and admin sessions cannot call it.

Code: `server/services/keys.js` (secret derivation, key creation) and `shared/crypto.js`.

### The draw (`server/services/draw.js`)
1. **Compare-and-swap lock:** `UPDATE events SET draw_state='in_progress' WHERE draw_state='none'`.
   Exactly one request wins; concurrent or repeated requests get `409`.
2. A **uniformly random derangement** is generated with Node's CSPRNG (`crypto.randomInt`) via
   rejection-sampled Fisher–Yates shuffles. No one draws themselves; everyone gives and receives once.
   Works for any n ≥ 2, odd or even.
3. For each pair a relay thread is created: a random 128-bit thread id, a random AES-256 thread key,
   and two random 256-bit bearer tokens (giver side, recipient side).
4. Each participant's payload contains their recipient's name, plus the thread keys, tokens and
   capsules for both of their conversations. It is **padded to a fixed 2 KiB** (so ciphertext length
   doesn't reveal name length) and sealed to *their* public key using **ECIES: ephemeral ECDH P-256 →
   HKDF-SHA-256 → AES-256-GCM**, with AAD binding it to `(event, participant, draw generation)`.
5. All ciphertexts, thread rows (inserted in **independently shuffled order**, with no participant
   columns) and the event status change are committed in **one transaction**. On any failure nothing is
   saved and the lock is released.
6. The permutation and payloads exist only in local variables, are overwritten in a `finally` block,
   and are never logged, queued, written to temp files or returned. The API response contains only the
   participant count and timestamp.

**Everyone on the participant list (not removed) is included**, whether or not they have signed
in. The draw first creates keys for anyone who doesn't have one yet. People who never signed in can
do so after the draw, with their invitation link or an emailed code, and see their recipient.

### Reveal
The browser fetches `/api/me/assignment`, decrypts it locally, and checks the payload's embedded
owner, event and generation. The server records only the boolean "has revealed" (no timestamp).

### Draw correctness guarantees (tested)
No self-assignment; bijection; n = 2, 3 and 7; uniform distribution for n = 3; concurrent requests
produce exactly one draw; repeated requests never change ciphertexts; participant changes are blocked
after the draw; a second device opens the same assignment after email sign-in; key secrets appear
in no database table; one participant's secret cannot open another's key.

### Reset
Allowed only while **no participant has revealed** (so nobody can ever learn two different
assignments), requires typing `RESET <event title>`, deletes all ciphertexts, threads and messages,
increments the draw generation (old ciphertexts' AAD can never validate again) and emails everyone.

---

## 4. Anonymous messaging

- **Encrypted with a per-pair key.** Messages are encrypted in the browser with the pair's AES-256-GCM
  thread key (AAD binds thread id and sender side). The server stores only ciphertext. The thread
  key exists only inside the two participants' encrypted assignments. Because the server can open
  those (§7), this is **not** end-to-end encryption against a server operator. It does keep messages
  unreadable to admins and to database readers.
- **Access control without a mapping.** A thread row contains no participant ids, only HMACs of two
  bearer tokens. To read or post, a participant needs a valid session *in the same event* **and** the
  thread's token, which only exists inside their own encrypted assignment. Thread ids and tokens are
  sent in POST bodies, never in URLs, so they don't appear in access logs.
- **Notifications without a stored link.** To email "you have a new message", the sender's browser
  presents a **capsule**: a blob sealed by the server at draw time (AES-256-GCM, key derived from
  `APP_KEY`) naming the *other* party, bound to thread, event, side and draw generation. Capsules
  are delivered only inside encrypted assignments and are **never stored server-side**. A participant
  cannot forge a capsule or reuse one from a different thread to message arbitrary people (tested).
- **Batched notifications.** Instead of emailing per message, the server sets a boolean flag, and a
  periodic digest (default every 10 minutes) emails everyone with pending flags in one batch, at most
  once per window per type. Emails never contain message content, the sender, or a thread reference.
- **Anonymity semantics.** The recipient never learns their Santa's identity from the app. The Santa,
  of course, knows who their recipient is; the UI says so explicitly.
- **Abuse controls.** 1,000-character limit (client) and ciphertext size limit (server); rate limits;
  plain-text rendering only (no `v-html`, so a malicious message cannot inject markup); recipients can
  report a message (admins see only the count by reason); messaging can be disabled per event.

## 5. Wishlists

Before the draw, a participant's wishlist is sealed to **their own public key**, so they can edit it.
After the draw, their browser re-encrypts it with the thread key of their "my Secret Santa"
conversation, so their Santa can read it. Admins and database readers see only ciphertext.

## 6. `APP_KEY`: what it protects and how to look after it

`APP_KEY` is used for: **participant key secrets** (§3); HMACs of session tokens, verification
tokens, sign-in codes and relay tokens; encryption of admin TOTP secrets; sealing relay capsules.

**`APP_KEY` plus the database means full access to assignments, messages and wishlists.** Treat it
like the master key it is:
- keep it in the server environment or a secret manager, **never** in the database, a backup, the
  repository or a ticket;
- back it up separately from database backups (losing it makes every existing assignment unopenable);
- limit who can read the production environment.

**Rotation:** do **not** rotate `APP_KEY` while an event is open or drawn. Existing keys could no
longer be unwrapped, so nobody could open their assignment. Rotating also signs everyone out,
invalidates pending invitation and sign-in links, breaks admin TOTP (re-enrol via
`npm run admin:reset -- --disable-mfa`) and breaks message notifications. Rotate between events
(after an event is completed and nobody needs it any more).

## 7. Residual trust: the server and its operators

Be clear about this: **anyone who controls the production server, or who holds both the database
and `APP_KEY`, can learn every assignment and read messages and wishlists.** They can:
- derive participant key secrets from `APP_KEY` and unwrap keys stored in the database;
- observe the draw as it runs (the permutation is computed on the server);
- serve modified code to users.

The app therefore promises: **admins (as app users) and database readers cannot discover
assignments.** It does **not** protect against a compromised or malicious server operator.
For a company Secret Santa this is a deliberate trade-off for zero-friction sign-in on any device.

**Mitigations:**
- restrict production and deploy access to a small, trusted group, ideally not participants;
- deploy from reviewed commits, and avoid deploying around the draw;
- keep `APP_KEY` out of backups and logs;
- keep the default logging (no request bodies, URLs or IPs are logged);
- don't add analytics to `/app/*`.

## 8. Known limitations & residual risks

1. **Email is the only factor.** Anyone who can read a participant's inbox (or use their unlocked
   laptop) can sign in and see their assignment. Sign-in codes expire in 15 minutes, are single use,
   and are rate limited.
2. **Timing side channels for database readers.** `relay_messages.created_at` and the timestamps of
   digest emails in `email_notifications` could, with repeated snapshots and statistical analysis,
   hint that a given participant received messages around the time a given thread was active.
   Mitigations: batched digests, no last-seen or reveal timestamps, and shuffled thread insertion.
   They don't eliminate the risk, especially in very small events. Message timestamps are not visible
   to admins.
3. **Late additions** to the participant list cannot be made after the draw without a reset.
4. **Reports are content-blind.** Organisers can't verify a reported message; the UI points people to HR.
5. **In-memory rate limiting** is per process. Behind several instances, put a shared limiter (for
   example at the reverse proxy) in front.
6. **No independent verifiability of the draw.** Participants must trust that the server ran an
   honest draw.
7. **JavaScript memory.** Decrypted values are cleared from variables where possible, but JS strings
   are immutable and garbage-collected, so copies may linger in memory until reused.

## 9. Other controls

- Sessions: random 256-bit tokens in `HttpOnly`, `SameSite=Lax`, `Secure` cookies (production,
  `__Host-` prefix). Only HMACs are stored. Admins and participants have separate cookies and guards.
- CSRF: double-submit token on every state-changing request, plus an `Origin` check.
- Input validation on every route with JSON Schema. `additionalProperties: false` means unknown fields
  are **rejected**, preventing mass assignment. Queries are parameterised via Knex.
- Strict CSP (`script-src 'self'`, no inline scripts or styles, `frame-ancestors 'none'`), HSTS,
  `nosniff`, `Referrer-Policy: no-referrer`, COOP. Email previews get a separate restrictive CSP and
  render inside sandboxed iframes.
- Key secrets are sent only in `Cache-Control: no-store` responses to the owner's session, and are
  redacted from logs.
- Invitation tokens: 256-bit, single-use, 72-hour expiry, bound to participant **and** email, stored
  as HMACs. They are consumed only by an explicit button press, so corporate link scanners can't burn
  them, and minted at send time, so they never sit in the job queue.
- Sign-in codes: 8 digits, 15-minute expiry, burned after 5 wrong attempts. Rate limited per address
  and per IP. Invited and uninvited addresses get identical responses, so nobody can probe who is invited.
- Admin auth: scrypt (N=2¹⁵) password hashes; a 12+ character policy; lockout after 5 failures;
  optional RFC 6238 TOTP with replay protection; email-based reset (single use, 30 minutes, signs out
  all sessions); a CLI break-glass reset. There is no public admin sign-up and no default password.
- Logging: route pattern, status and duration only. No URLs, IPs, headers or bodies, and
  secret-bearing fields are redacted if they ever appear.
- Audit log: only allow-listed metadata keys are written, so confidential values can't be logged by
  accident (tested).
- CSV export contains operational statuses only, with spreadsheet formula injection neutralised.

## 10. Key versioning

- Envelopes carry `v` (format version), `suite` (`ECDH-P256+HKDF-SHA256+A256GCM`) and `kid` (key id:
  the first 16 bytes of SHA-256 over the SPKI). Wrapped keys carry `v` and their KDF parameters.
- `participant_keys.key_version` supports replacing a key. Old keys are kept as revoked. If an admin
  changes a participant's email before the draw, the old key is revoked and a new one is created when
  they verify the new address.
- `CRYPTO_KEY_VERSION` documents the current format. A future format would bump the version and keep
  the old decoder until every event using it is completed.

## Reporting a vulnerability

Please contact the Thalia Technologies IT security team directly rather than opening a public issue.
