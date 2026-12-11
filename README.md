# Thalia Secret Santa

**A little mystery. A lot of Christmas cheer.**

A private Secret Santa web app for **Thalia Technologies Pvt. Ltd.** Organisers invite colleagues,
track participation and send reminders. Participants verify their email, reveal their recipient,
leave wishlist hints and chat anonymously.

**Organisers cannot see who drew whom, and neither can anyone reading the database.** Assignments,
messages and wishlists are stored encrypted. Participants open theirs by signing in with their work
email, on any device, with no passwords or recovery codes. Read **[SECURITY.md](SECURITY.md)** for
exactly what that does and doesn't mean (in short: whoever controls the server and `APP_KEY` could
decrypt everything).

---

## Contents
- [Features](#features)
- [Architecture](#architecture)
- [Quick start (local development)](#quick-start-local-development)
- [Creating the first admin](#creating-the-first-admin)
- [Trying the full flow locally](#trying-the-full-flow-locally)
- [Testing](#testing)
- [Configuration](#configuration)
- [Resend setup](#resend-setup)
- [Production deployment](#production-deployment)
- [Operations](#operations)
- [Troubleshooting](#troubleshooting)
- [Assumptions & decisions](#assumptions--decisions)

## Features

**Organisers (admins)**
- Dashboard with live counts (invited, verified, ready, have drawn, yet to draw), countdowns, next-step guidance and recent activity.
- Participant management: add, edit, remove/restore, search and filter; CSV import with row-by-row validation preview; CSV template; status-only CSV export.
- Invitation delivery status, resend with cooldown.
- Event settings: title, organisation, welcome note, draw-open / reveal-by / exchange dates, budget range, guidelines, venue, messaging and wishlist toggles.
- Draw: eligibility checks, typed confirmation, atomic and idempotent, aggregate results only, "draw is ready" emails, completion. Reset is allowed only before anyone has revealed.
- Reminders (not verified, not revealed) with preview and cooldown; announcements with audience targeting and preview; operational delivery log.
- Audit log, TOTP two-factor authentication, password change and reset, test email.

**Participants**
- Invitation link → verify → festive welcome and rules. That's it: keys are created automatically.
- Passwordless sign-in with an emailed 8-digit code or a magic link.
- Gift-box reveal animation (respects reduced motion), revisitable at any time.
- Wishlist, readable only by your own Secret Santa.
- Two anonymous, encrypted conversations: **My recipient** (you appear as "Your Secret Santa") and **My Secret Santa**. Read/unread state, report button, and email notifications that never include content or the sender.
- Works on any browser or device after email sign-in; notification preferences.

## Architecture

| Layer | Choice |
|---|---|
| Frontend | Vue 3 + Vite, JavaScript, Tailwind CSS v4, self-hosted Inter and Fraunces fonts, Lucide icons (bundled) |
| Backend | Node.js 22+ with Fastify 5 (JSON-schema validation, helmet, rate limiting) |
| Database | Knex migrations: **SQLite** for zero-setup development, **MySQL 8** or **PostgreSQL** in production |
| Jobs | Built-in database-backed queue (idempotency keys, retries with backoff), run in-process or as a separate worker |
| Email | Resend HTTP API (with `Idempotency-Key`), plus a dev mailbox driver |
| Crypto | Web Crypto API only (ECDH P-256, HKDF, AES-256-GCM), shared verbatim by browser and server: `shared/crypto.js` |

**Why Node.js rather than Laravel?** The brief preferred Laravel, but the repository was empty and
PHP isn't installed in this environment, so a Laravel build couldn't be run or tested here. Node gives:
- one language end to end;
- the **same audited Web Crypto primitives** on server and client: the module that seals assignments at draw time is the one that opens them in the browser, which removes a whole class of interoperability bugs;
- a single low-cost process with no Redis.

The structure keeps a Laravel-style separation of concerns: routes, services, email, jobs, migrations, seeders and CLI commands.

```
client/            Vue SPA (views/participant, views/admin, components, lib/vault.js = all client crypto)
server/
  app.js           Fastify app: security headers, CSP, error handling, SPA hosting
  routes/          public, participant (+ relay), admin-auth, admin-events, admin-participants, dev
  services/        draw, relay, email (templates, Resend driver), jobs, audit, participants
  plugins/auth.js  sessions, CSRF, role guards
  db/              migrations, seeds
  cli/             migrate, seed, create-admin, reset-admin, worker, email-test, generate-key
shared/crypto.js   Web Crypto composition used by both sides
tests/server       node:test (API, crypto, privacy, concurrency)
tests/client       Vitest + Vue Test Utils (components, a11y, XSS)
tests/e2e          Browser flow using a locally installed Chrome/Edge
```

## Quick start (local development)

Requirements: **Node.js 22.12+** (tested on 24) and npm. No database server is needed for development.

```bash
npm install
npm run key:generate        # creates .env from .env.example and sets APP_KEY
npm run migrate             # creates storage/secret-santa.sqlite
npm run seed                # optional: demo event with fictional @example.com people
npm run admin:create -- --email you@example.com --name "Your Name"
```

Then choose one of:

```bash
# A) Hot-reload development: API on :3000, Vite on :5173
#    Set APP_URL=http://localhost:5173 in .env first (email links and the CSRF Origin check use it)
npm run dev                 # open http://localhost:5173

# B) Production-like: one process serving the built app
#    Keep APP_URL=http://localhost:3000
npm run build && npm start  # open http://localhost:3000
```

With `MAIL_DRIVER=log` (the dev default), no email is sent. Every email is stored and viewable at
**`/dev/mailbox`**, including invitation and sign-in links. This route doesn't exist in production.

## Creating the first admin

There's no public admin registration and no default password.

```bash
npm run admin:create -- --email organiser@your-company.example --name "Organiser Name"
# prompts for a password (hidden input), min 12 chars, 3 character classes
```

For non-interactive environments (e.g. a one-off container job), set `ADMIN_PASSWORD` in the
command's environment instead of being prompted. After signing in at `/admin/login`, enable
two-factor authentication under **Account**.

Recovery:
```bash
npm run admin:reset -- --email organiser@your-company.example                # new password
npm run admin:reset -- --email organiser@your-company.example --disable-mfa --keep-password
```
Admins can also use **Forgot password** on the login page (an emailed single-use link, valid 30 minutes).

## Trying the full flow locally

1. `npm run seed`, then sign in at `/admin/login`.
2. Open **Thalia Secret Santa 2026 (Demo)** → **Open & send invitations**.
3. Open `/dev/mailbox`, click an invitation's **Verify my email & join** (it opens in a new tab). Use a different browser profile or a private window per participant.
4. Optional: nobody has to sign in before the draw. Everyone on the list is included.
5. Admin → **Draw** → type the title → **Run the draw** → **Email participants**.
6. Participants: **Reveal my recipient**, add wishlist hints, send messages.

Or run all of that automatically in a headless browser (needs Chrome or Edge installed, and the
app running on :3000 with a freshly seeded database):

```bash
npm run test:e2e -- http://localhost:3000 you@example.com 'your-admin-password'
# screenshots → storage/screenshots/
```

## Testing

```bash
npm test                    # server (node:test) + client (Vitest)
npm run test:server         # 62 tests: auth, invitations, draw, keys, privacy, relay, admin, crypto
npm run test:client         # 14 tests: components, reduced motion, keyboard, XSS, redirects
npm run build               # production frontend build
```

Server tests use in-memory SQLite by default. To run the same suite against a real MySQL or
PostgreSQL server (it drops and recreates the schema in that database):
```bash
TEST_DB_CONNECTION=mysql DB_USERNAME=root DB_PASSWORD=... TEST_DB_DATABASE=secret_santa_test npm run test:server
```

Highlights of what's covered:
- no self-assignment and a bijection (n = 2…60, plus full API flows for 2, 3 and 7 people);
- concurrent and repeated draw requests;
- decryption only with the owner's key, and no API path to another participant's ciphertext;
- admin responses, CSV exports, audit logs, job and email tables free of mappings and names;
- relay access only for the pair, capsule forgery rejected, notifications anonymous and de-duplicated;
- token single use and expiry, code brute-force lockout, rate limits;
- Resend transient and permanent failures, CSRF and Origin checks, rejected mass assignment, MFA replay, password reset.

## Configuration

All configuration is in environment variables. See **[.env.example](.env.example)** for every variable with comments. Key ones:

| Variable | Purpose |
|---|---|
| `APP_ENV` | `development` / `production` / `test` |
| `APP_URL` | Public base URL (used in emails and for the Origin check). `https://` is required in production. |
| `APP_KEY` | 32+ random bytes, base64. `npm run key:generate`. **Unlocks participant keys:** keep it out of the database and backups, back it up separately, and never rotate it during an event (SECURITY.md §6). |
| `DB_CONNECTION` | `sqlite`, `mysql` or `pgsql`, plus `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_SSL` |
| `MAIL_DRIVER` | `resend` (required in production) or `log` |
| `RESEND_API_KEY` | Resend API key (secret) |
| `SECRET_SANTA_FROM_EMAIL` / `SECRET_SANTA_FROM_NAME` | Sender identity, e.g. `santa@mail.your-domain.example` / `Thalia Secret Santa` |
| `QUEUE_CONNECTION` | `database` (the built-in queue) |
| `RUN_WORKER_IN_PROCESS` | `true` runs jobs inside the web process; `false` means run `npm run worker` separately |
| `SESSION_SECURE_COOKIE` | Must be `true` in production |
| `TRUST_PROXY` | `true` behind a reverse proxy (for correct client IPs in rate limiting) |
| `MESSAGE_NOTIFY_INTERVAL_MINUTES` | Batching window for anonymous-message emails (default 10) |
| `MAIL_RATE_PER_SECOND` | Maximum emails sent per second (default 2; 0 = unthrottled) |
| `CRYPTO_KEY_VERSION` | Current key/envelope format version |

In production the app **refuses to start** with an unsafe configuration: no `APP_KEY`, non-HTTPS
`APP_URL`, insecure cookies, or a missing Resend key or sender.

## Resend setup

1. Create a Resend account and **verify a sending domain** (add the DNS records Resend shows; a subdomain such as `mail.your-domain.example` is recommended).
2. Create an API key with **sending access** only.
3. Set `MAIL_DRIVER=resend`, `RESEND_API_KEY`, `SECRET_SANTA_FROM_EMAIL` (on the verified domain) and `SECRET_SANTA_FROM_NAME`.
4. Check the setup without emailing anyone else:
   ```bash
   npm run email:test -- --to you@your-company.example
   ```
   Or use **Admin → Account → Send me a test email**.
5. **Safe testing:** before verifying a domain, Resend only lets you send to your own account address, and its documented test addresses (e.g. `delivered@resend.dev`) let you exercise the API without real delivery. During development, keep `MAIL_DRIVER=log`.

How sending works:
- Emails are queued and sent by the worker, at most `MAIL_RATE_PER_SECOND` per second (default 2, Resend's default limit). A burst, such as 200 invitations, simply drains over a couple of minutes.
- If Resend still answers 429 (too many requests), all email sending pauses for as long as Resend asks (`Retry-After`). The email is then retried without counting as a failed attempt, so nothing is lost or marked failed because of rate limits. Run only **one** worker, or the limit applies per worker.
- Anonymous-message notifications are batched: at most **one email per person per `MESSAGE_NOTIFY_INTERVAL_MINUTES`** (default 10), however many messages they receive.
- Transient errors (network, 429, 5xx) retry with exponential backoff, up to 6 attempts.
- Permanent errors (422 invalid address, 401/403 bad key) are marked **failed**, with a safe error code shown to admins. A dashboard banner appears if Resend rejects the credentials.
- Each email has an application idempotency key, also sent as Resend's `Idempotency-Key`, so retries never duplicate.

## Production deployment

**Minimum:** one small VM or container plus MySQL 8 or PostgreSQL 14+, behind an HTTPS reverse proxy (Caddy, nginx, a cloud load balancer).

### With Docker Compose (app + MySQL)
```bash
cp .env.example .env
# edit .env: APP_ENV=production, APP_URL=https://santa.your-domain.example, SESSION_SECURE_COOKIE=true,
#            TRUST_PROXY=true, MAIL_DRIVER=resend, RESEND_API_KEY, SECRET_SANTA_FROM_EMAIL,
#            DB_USERNAME/DB_PASSWORD (strong), and APP_KEY (generate one with: npm run key:generate, or
#            node -e "console.log('base64:'+require('crypto').randomBytes(32).toString('base64'))")
docker compose up -d --build                     # runs migrations on start
docker compose exec app node server/cli/create-admin.js --email you@your-company.example --name "Your Name"
```
The container listens on `127.0.0.1:3000`. Point your TLS reverse proxy at it.

### Without Docker
```bash
npm ci && npm run build
npm prune --omit=dev
APP_ENV=production node server/cli/migrate.js
APP_ENV=production node server/index.js          # e.g. under systemd or pm2
# optional: RUN_WORKER_IN_PROCESS=false on the web process, plus `node server/cli/worker.js` as a second service
```

**Health checks:** `GET /api/health` (liveness) and `GET /api/health/ready` (checks the database).

**Backups:** back up the database as usual. Backups contain only ciphertext for assignments,
messages and wishlists. Store `APP_KEY` separately, in your secret manager.

**Access:** keep production and deploy access to a small, trusted group. Ideally they shouldn't be
participants, and nobody should deploy around the time of the draw (see SECURITY.md §7).

## Operations

| Task | Command |
|---|---|
| Apply migrations | `npm run migrate` |
| Roll back last batch | `npm run migrate:rollback` |
| Migration status | `npm run migrate -- status` |
| Standalone worker | `npm run worker` |
| Create admin | `npm run admin:create -- --email … --name "…"` |
| Reset admin password / MFA | `npm run admin:reset -- --email … [--disable-mfa] [--keep-password]` |
| Test email config | `npm run email:test -- --to …` |

Expired sessions, tokens and old job records are cleaned up hourly by the worker.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Invalid configuration: APP_KEY is required` | Run `npm run key:generate`. |
| "Your session security token is missing or expired" on every action | `APP_URL` doesn't match the URL in the browser (Origin check). In `npm run dev` use `APP_URL=http://localhost:5173`; with `npm start` use `:3000`. |
| Invitation emails show `provider_auth_failed` | The Resend API key is wrong, or the sender domain isn't verified. Fix it, then use **Resend** on each participant. |
| `invalid_email_request` | The address was rejected by Resend. Correct the participant's email. |
| Invitation link says "invalid or expired" | Links expire after 72 h and work once. The participant can sign in with a code from the home page, or you can resend the invitation. |
| "We couldn’t open your assignment" for everyone | `APP_KEY` changed since the keys were created. Restore the original `APP_KEY`. Never rotate it during an event (SECURITY.md §6). |
| Draw button disabled | Needs ≥ 2 participants on the list (not removed), and the draw-open date (if set) must have passed. |
| A draw was interrupted (server crash) | Nothing is saved until the final transaction. A stuck "in progress" lock expires after 5 minutes. |
| No emails in development | `MAIL_DRIVER=log`: look at `/dev/mailbox`. The worker must be running (in-process by default). |
| `better-sqlite3` install fails | Use Node 22/24 LTS (prebuilt binaries), or use MySQL/PostgreSQL for development. |

## Assumptions & decisions

- **Stack:** Node and Fastify instead of Laravel (see [Architecture](#architecture)).
- **Everyone on the list is drawn.** The draw includes every active participant, whether or not they've signed in. Keys for people who haven't are created at draw time, and they see their recipient when they first sign in.
- **Dates:** "draw opens" is the earliest time the draw can run and reveals can happen. "Reveal by" is an advisory deadline used in UI and reminders: reveals are never blocked afterwards, because participants must always be able to revisit their assignment.
- **No recovery codes, not tied to a browser.** Each participant's key is locked with a secret derived from `APP_KEY` (kept outside the database) and released only to their signed-in session. This was chosen for ease of use. The trade-off is that a server operator with `APP_KEY` could decrypt assignments (SECURITY.md §7).
- **Messaging model:** each participant has two threads, one with their recipient (as anonymous Santa) and one with their own Santa. Messages are encrypted (unreadable to organisers and database readers). Notifications are batched.
- **Wishlists** are encrypted and shared only with the participant's own Santa, after the draw.
- **Sign-in codes are emailed per address.** If someone is invited to several events, they can switch events in Settings.
- **Admins are separate accounts** (created via CLI). An organiser who also participates uses their normal participant invitation. Admin visibility gives them no extra insight into pairings.
- **No analytics or error tracking** is included. If you add any, keep the participant pages (`/app/*`) out of it.
