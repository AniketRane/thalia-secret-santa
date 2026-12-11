import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, eventWithParticipants, runDraw, Participant, extractCode, lastMailTo } from './helpers.js';
import { openSealed, contexts, unwrapPrivateKey, b64uEncode, randomBytes } from '../../shared/crypto.js';

const NAMES_7 = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson', 'Linus Torvalds', 'Radia Perlman', 'Tim Berners'];

function assertValidDerangement(people) {
  const byName = new Map(people.map((p) => [p.name, p]));
  const recipients = people.map((p) => p.assignment.recipient.name);
  assert.equal(new Set(recipients).size, people.length, 'every recipient assigned exactly once');
  for (const p of people) {
    assert.notEqual(p.assignment.recipient.name, p.name, `${p.name} must not draw themselves`);
    assert.ok(byName.has(p.assignment.recipient.name));
    assert.equal(p.assignment.participantId, p.id, 'payload is bound to its owner');
  }
}

for (const n of [2, 3, 7]) {
  test(`full draw with ${n} participants produces a valid derangement only participants can read`, async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, NAMES_7.slice(0, n));
      const res = await runDraw(admin, event);
      assert.equal(res.status, 200, res.body);
      assert.deepEqual(Object.keys(res.json).sort(), ['drawnAt', 'ok', 'participantCount']);
      assert.equal(res.json.participantCount, n);
      for (const p of people) await p.fetchAssignment();
      assertValidDerangement(people);
    } finally {
      await ctx.close();
    }
  });
}

describe('draw integrity and privacy', () => {
  let ctx;
  let admin;
  let event;
  let people;

  before(async () => {
    ctx = await setup();
    ({ admin, event, people } = await eventWithParticipants(ctx, NAMES_7));
  });
  after(() => ctx.close());

  test('concurrent draw requests create exactly one draw', async () => {
    const results = await Promise.all([runDraw(admin, event), runDraw(admin, event), runDraw(admin, event)]);
    const ok = results.filter((r) => r.status === 200);
    assert.equal(ok.length, 1, `exactly one draw succeeds: ${results.map((r) => r.status)}`);
    for (const r of results.filter((x) => x.status !== 200)) assert.equal(r.status, 409);
    const count = await ctx.db('encrypted_assignments').where({ event_id: event.id }).count({ c: '*' }).first();
    assert.equal(Number(count.c), NAMES_7.length);
    const threads = await ctx.db('relay_threads').where({ event_id: event.id }).count({ c: '*' }).first();
    assert.equal(Number(threads.c), NAMES_7.length);
  });

  test('repeated draw requests never change assignments', async () => {
    const before = await ctx.db('encrypted_assignments').orderBy('id').select('envelope');
    const again = await runDraw(admin, event);
    assert.equal(again.status, 409);
    assert.equal(again.json.error.code, 'already_drawn');
    const afterRows = await ctx.db('encrypted_assignments').orderBy('id').select('envelope');
    assert.deepEqual(afterRows, before);
    for (const p of people) await p.fetchAssignment();
    assertValidDerangement(people);
  });

  test('a participant cannot decrypt or fetch anyone else’s assignment', async () => {
    const [alice, bob] = people;
    // The API has no parameter to request another participant's ciphertext…
    const viaQuery = await alice.http.get(`/api/me/assignment?participantId=${bob.id}`);
    assert.equal(viaQuery.status, 400, 'unknown query parameters are rejected');
    const own = await alice.http.get('/api/me/assignment');
    assert.equal(own.json.participantId, alice.id);
    // …and even with direct database access, Bob's ciphertext does not open with Alice's key.
    const bobRow = await ctx.db('encrypted_assignments').where({ participant_id: bob.id }).first();
    await assert.rejects(
      openSealed(alice.privateKey, JSON.parse(bobRow.envelope), contexts.assignment(event.id, bob.id, bobRow.draw_generation)),
    );
  });

  test('database rows contain no plaintext names or mapping', async () => {
    const names = NAMES_7.map((n) => n.toLowerCase());
    const leaks = [];
    for (const table of ['encrypted_assignments', 'relay_threads', 'jobs', 'email_notifications', 'audit_logs', 'events']) {
      const rows = await ctx.db(table).select('*');
      for (const row of rows) {
        const s = JSON.stringify(row).toLowerCase();
        for (const name of names) if (s.includes(name)) leaks.push(`${table}: ${name}`);
      }
    }
    assert.deepEqual(leaks, []);
    const threadCols = Object.keys((await ctx.db('relay_threads').first()) ?? {});
    assert.ok(!threadCols.some((c) => /participant|giver|recipient_id|santa_id/.test(c)), `thread columns: ${threadCols}`);
  });

  test('admin endpoints never return assignments, recipients or relay data', async () => {
    // Fetch every admin read endpoint and make sure no recipient relationship is present.
    const urls = [
      '/api/admin/events',
      `/api/admin/events/${event.id}`,
      `/api/admin/events/${event.id}/dashboard`,
      `/api/admin/events/${event.id}/draw`,
      `/api/admin/events/${event.id}/participants`,
      `/api/admin/events/${event.id}/audit`,
      `/api/admin/events/${event.id}/emails`,
      `/api/admin/events/${event.id}/participants/export.csv`,
      `/api/admin/events/${event.id}/reminders?type=not_revealed`,
    ];
    const forbiddenKeys = /recipient|assignment|envelope|thread|giving|receiving|capsule|santa|ciphertext|wishlist|wrap|privateKey/i;
    for (const url of urls) {
      const res = await admin.get(url);
      assert.equal(res.status, 200, `${url}: ${res.body}`);
      if (res.json) {
        const walk = (v, path) => {
          if (v && typeof v === 'object') {
            for (const [k, val] of Object.entries(v)) {
              const settingFlag = k === 'wishlistEnabled' || k === 'messagingEnabled';
              assert.ok(settingFlag || !forbiddenKeys.test(k), `${url} exposes key ${path}.${k}`);
              walk(val, `${path}.${k}`);
            }
          }
        };
        walk(res.json, '$');
      }
      // A participant row must only ever mention that participant's own name.
      if (url.endsWith('/participants')) {
        for (const row of res.json.participants) {
          const others = NAMES_7.filter((n) => n !== row.name);
          const s = JSON.stringify(row);
          for (const o of others) assert.ok(!s.includes(o), `row for ${row.name} mentions ${o}`);
        }
      }
      if (url.endsWith('.csv')) {
        for (const line of res.body.trim().split('\r\n').slice(1)) {
          const mentioned = NAMES_7.filter((n) => line.includes(n));
          assert.equal(mentioned.length, 1, `CSV line mentions exactly one person: ${line}`);
        }
      }
    }
    // There is no admin route to read assignments or messages.
    for (const url of [
      `/api/admin/events/${event.id}/assignments`,
      `/api/admin/events/${event.id}/messages`,
      `/api/admin/events/${event.id}/threads`,
      `/api/admin/events/${event.id}/participants/${people[0].id}/assignment`,
    ]) {
      assert.equal((await admin.get(url)).status, 404, url);
    }
    // And the admin session cannot use participant endpoints.
    assert.equal((await admin.get('/api/me/assignment')).status, 401);
    assert.equal((await admin.post('/api/relay/thread', { threadId: 'a'.repeat(32), token: 'abc' })).status, 401);
  });

  test('participant changes are locked once drawn', async () => {
    const add = await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Late Comer', email: 'late@test.example' });
    assert.equal(add.status, 409);
    const edit = await admin.patch(`/api/admin/events/${event.id}/participants/${people[0].id}`, { name: 'Renamed' });
    assert.equal(edit.status, 409);
    const remove = await admin.post(`/api/admin/events/${event.id}/participants/${people[0].id}/remove`);
    assert.equal(remove.status, 409);
    const key = await people[0].http.post('/api/me/keys', { publicKey: 'x', wrappedPrivateKey: {} });
    assert.equal(key.status, 404, 'participants cannot upload or replace keys');
  });

  test('reveal status is visible to admin as a boolean only', async () => {
    const p = people[0];
    assert.equal((await p.http.post('/api/me/assignment/revealed')).status, 200);
    const list = await admin.get(`/api/admin/events/${event.id}/participants`);
    const row = list.json.participants.find((r) => r.id === p.id);
    assert.equal(row.hasDrawn, true);
    assert.equal(row.stage, 'drawn');
    const dash = await admin.get(`/api/admin/events/${event.id}/dashboard`);
    assert.equal(dash.json.stats.drawn, 1);
    assert.equal(dash.json.stats.yetToDraw, NAMES_7.length - 1);
  });

  test('reset is refused once anyone has revealed', async () => {
    const res = await admin.post(`/api/admin/events/${event.id}/draw/reset`, { confirm: `RESET ${event.title}` });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'already_revealed');
  });
});

describe('draw eligibility and reset', () => {
  test('draw needs two participants and explicit confirmation — nobody has to sign in first', async () => {
    const ctx = await setup();
    try {
      const { admin, event } = await eventWithParticipants(ctx, ['Solo Person'], { join: false });
      let res = await runDraw(admin, event);
      assert.equal(res.status, 409);
      assert.equal(res.json.error.code, 'not_enough_participants');
      const add = await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Second Person', email: 'second@test.example' });
      assert.equal(add.status, 200, add.body);
      const preview = await admin.get(`/api/admin/events/${event.id}/draw`);
      assert.equal(preview.json.eligibleCount, 2);
      assert.equal(preview.json.unverifiedCount, 2);
      assert.equal(preview.json.canDraw, true);
      res = await admin.post(`/api/admin/events/${event.id}/draw`, { confirm: 'wrong title' });
      assert.equal(res.status, 400);
      res = await runDraw(admin, event);
      assert.equal(res.status, 200);
      assert.equal(res.json.participantCount, 2);
      const e = await ctx.db('events').where({ id: event.id }).first();
      assert.equal(e.draw_state, 'complete');
    } finally {
      await ctx.close();
    }
  });

  test('everyone on the list is drawn, including people who never signed in; they can see it later', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['P One', 'P Two', 'P Three', 'P Four', 'P Five'], { join: false });
      await people[0].join(); // only one person has signed in
      const res = await runDraw(admin, event);
      assert.equal(res.status, 200, res.body);
      assert.equal(res.json.participantCount, 5);
      // The others sign in for the first time after the draw (invitation link or emailed code)…
      for (const p of people.slice(1)) await p.join();
      for (const p of people) await p.fetchAssignment();
      assertValidDerangement(people);
      // …and the participant list is locked: late additions are refused.
      const add = await admin.post(`/api/admin/events/${event.id}/participants`, { name: 'Too Late', email: 'late@test.example' });
      assert.equal(add.status, 409);
    } finally {
      await ctx.close();
    }
  });

  test('reset before any reveal invalidates old ciphertexts and allows a fresh draw', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['R One', 'R Two', 'R Three']);
      await runDraw(admin, event);
      const bad = await admin.post(`/api/admin/events/${event.id}/draw/reset`, { confirm: 'RESET nope' });
      assert.equal(bad.status, 400);
      const ok = await admin.post(`/api/admin/events/${event.id}/draw/reset`, { confirm: `RESET ${event.title}` });
      assert.equal(ok.status, 200, ok.body);
      assert.equal(Number((await ctx.db('encrypted_assignments').count({ c: '*' }).first()).c), 0);
      assert.equal(Number((await ctx.db('relay_threads').count({ c: '*' }).first()).c), 0);
      await ctx.drain();
      for (const p of people) assert.ok(ctx.mailer.outbox.some((m) => m.to === p.email && /reset/i.test(m.subject)));
      const again = await runDraw(admin, event);
      assert.equal(again.status, 200);
      for (const p of people) await p.fetchAssignment();
      assert.ok(people.every((p) => p.assignment.generation === 2));
      assertValidDerangement(people);
    } finally {
      await ctx.close();
    }
  });
});

describe('automatic participant keys (no recovery codes)', () => {
  test('verifying creates a key; any signed-in device opens the same assignment', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['K One', 'K Two', 'K Three']);
      assert.equal(Number((await ctx.db('participant_keys').count({ c: '*' }).first()).c), 3, 'one key per verified participant');
      // Repeated /api/me calls never create extra keys.
      await Promise.all([people[0].http.get('/api/me'), people[0].http.get('/api/me')]);
      assert.equal(Number((await ctx.db('participant_keys').where({ participant_id: people[0].id }).count({ c: '*' }).first()).c), 1);

      await runDraw(admin, event);
      const original = await people[0].fetchAssignment();

      // A second device: sign in with an emailed code, no recovery code needed.
      const device = new Participant(ctx, { name: people[0].name, email: people[0].email });
      await device.http.init();
      await device.http.post('/api/auth/signin/request', { email: people[0].email });
      await ctx.drain();
      const code = extractCode(lastMailTo(ctx.mailer, people[0].email));
      const signin = await device.http.post('/api/auth/signin/verify', { email: people[0].email, code });
      assert.equal(signin.status, 200, signin.body);
      device.id = people[0].id;
      await device.loadKey();
      const again = await device.fetchAssignment();
      assert.equal(again.recipient.name, original.recipient.name);
    } finally {
      await ctx.close();
    }
  });

  test('a database dump alone cannot open keys; secrets go only to the owner’s session', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['S One', 'S Two', 'S Three']);
      await runDraw(admin, event);
      const [alice, bob] = people;
      const aliceMe = (await alice.http.get('/api/me')).json;
      const bobMe = (await bob.http.get('/api/me')).json;

      // The wrapping secret is never stored anywhere in the database.
      const tables = ['participants', 'participant_keys', 'encrypted_assignments', 'relay_threads', 'sessions', 'jobs', 'email_notifications', 'audit_logs'];
      for (const t of tables) {
        const dump = JSON.stringify(await ctx.db(t).select());
        assert.ok(!dump.includes(aliceMe.key.wrapSecret), `${t} contains a key secret`);
      }
      // Without the secret (e.g. guessing, or another participant's secret) the key does not open.
      const wrapped = aliceMe.key.wrappedPrivateKey;
      await assert.rejects(unwrapPrivateKey(wrapped, b64uEncode(randomBytes(32)), contexts.privateKey(alice.id)), /incorrect/);
      await assert.rejects(unwrapPrivateKey(wrapped, bobMe.key.wrapSecret, contexts.privateKey(alice.id)), /incorrect/);
      // /api/me has no parameter to ask for someone else's key, and admins cannot call it.
      assert.equal((await alice.http.get(`/api/me?participantId=${bob.id}`)).json.key.keyId, aliceMe.key.keyId);
      assert.equal((await admin.get('/api/me')).status, 401);
      // A different APP_KEY (e.g. a stolen backup restored elsewhere) yields different secrets.
      const other = await setup();
      try {
        const { people: twins } = await eventWithParticipants(other, ['S One', 'S Two']);
        const twinMe = (await twins[0].http.get('/api/me')).json;
        assert.equal(twins[0].id, alice.id);
        assert.notEqual(twinMe.key.wrapSecret, aliceMe.key.wrapSecret);
      } finally {
        await other.close();
      }
    } finally {
      await ctx.close();
    }
  });

  test('removed participants are left out of the draw and get no assignment', async () => {
    const ctx = await setup();
    try {
      const { admin, event, people } = await eventWithParticipants(ctx, ['L One', 'L Two', 'L Three'], { join: false });
      const rm = await admin.post(`/api/admin/events/${event.id}/participants/${(await ctx.db('participants').where({ email: people[2].email }).first()).id}/remove`);
      assert.equal(rm.status, 200, rm.body);
      const res = await runDraw(admin, event);
      assert.equal(res.json.participantCount, 2);
      await people[0].join();
      await people[1].join();
      for (const p of people.slice(0, 2)) await p.fetchAssignment();
      assert.equal(people[0].assignment.recipient.name, 'L Two');
      assert.equal(people[1].assignment.recipient.name, 'L One');
    } finally {
      await ctx.close();
    }
  });
});
