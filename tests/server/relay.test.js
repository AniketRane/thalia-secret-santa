import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, eventWithParticipants, runDraw } from './helpers.js';
import { importThreadKey, encryptWithKey, decryptWithKey, padJson, unpadJson, contexts } from '../../shared/crypto.js';

describe('anonymous message relay', () => {
  let ctx;
  let admin;
  let event;
  let people;
  let santa; // giver
  let recipient; // santa's recipient
  let outsider; // someone not in this pair

  before(async () => {
    ctx = await setup();
    ({ admin, event, people } = await eventWithParticipants(ctx, ['Mia Message', 'Noah Note', 'Olive Ode', 'Pete Post']));
    await runDraw(admin, event);
    for (const p of people) await p.fetchAssignment();
    santa = people[0];
    recipient = people.find((p) => p.name === santa.assignment.recipient.name);
    outsider = people.find((p) => p !== santa && p !== recipient && p.assignment.recipient.name !== santa.name);
    ctx.mailer.outbox.length = 0;
  });
  after(() => ctx.close());

  test('both members of a pair share one thread, on opposite sides', () => {
    assert.equal(santa.assignment.giving.threadId, recipient.assignment.receiving.threadId);
    assert.equal(santa.assignment.giving.key, recipient.assignment.receiving.key);
    assert.notEqual(santa.assignment.giving.token, recipient.assignment.receiving.token);
  });

  test('messages flow both ways and stay anonymous', async () => {
    const s1 = await santa.send('giving', 'Hi! Any favourite snacks? 🎄');
    assert.equal(s1.status, 200, s1.body);
    const r1 = await recipient.send('receiving', 'I love dark chocolate!');
    assert.equal(r1.status, 200, r1.body);

    const seenByRecipient = await recipient.readThread('receiving');
    assert.equal(seenByRecipient.side, 'recipient');
    assert.deepEqual(seenByRecipient.messages.map((m) => [m.mine, m.text]), [
      [false, 'Hi! Any favourite snacks? 🎄'],
      [true, 'I love dark chocolate!'],
    ]);
    // Nothing in the API response identifies the Secret Santa.
    const raw = JSON.stringify(seenByRecipient.raw);
    assert.ok(!raw.includes(santa.name) && !raw.includes(santa.email) && !raw.includes(`"${santa.id}"`));
    for (const m of seenByRecipient.raw.messages) assert.deepEqual(Object.keys(m).sort(), ['ciphertext', 'id', 'iv', 'mine', 'readAt', 'sentAt']);

    const seenBySanta = await santa.readThread('giving');
    assert.equal(seenBySanta.messages.length, 2);
  });

  test('message contents are encrypted at rest (server only stores ciphertext)', async () => {
    const rows = await ctx.db('relay_messages').select('*');
    const dump = JSON.stringify(rows);
    assert.ok(!dump.includes('chocolate') && !dump.includes('snacks'));
  });

  test('only the two members of the pair can access the thread', async () => {
    const t = santa.assignment.giving;
    // Outsider tries with their own (valid) token against this thread id.
    const res = await outsider.http.post('/api/relay/thread', { threadId: t.threadId, token: outsider.assignment.giving.token });
    assert.equal(res.status, 403);
    // Outsider tries to send using their own capsule into someone else's thread.
    const key = await importThreadKey(t.key);
    const enc = await encryptWithKey(key, padJson({ text: 'x' }, 64), contexts.message(t.threadId, 'santa'));
    const send = await outsider.http.post('/api/relay/send', {
      threadId: t.threadId,
      token: outsider.assignment.giving.token,
      capsule: outsider.assignment.giving.capsule,
      iv: enc.iv,
      ciphertext: enc.ct,
    });
    assert.equal(send.status, 403);
    // A valid token for this thread but a capsule from another thread is rejected (no arbitrary messaging).
    const forged = await santa.http.post('/api/relay/send', {
      threadId: t.threadId,
      token: t.token,
      capsule: santa.assignment.receiving.capsule,
      iv: enc.iv,
      ciphertext: enc.ct,
    });
    assert.equal(forged.status, 403);
    // Signed-out users and admins get nothing.
    const anon = await ctx.client().init();
    assert.equal((await anon.post('/api/relay/thread', { threadId: t.threadId, token: t.token })).status, 401);
    assert.equal((await admin.post('/api/relay/thread', { threadId: t.threadId, token: t.token })).status, 401);
  });

  test('a tampered ciphertext fails authentication on the client', async () => {
    const t = recipient.assignment.receiving;
    const key = await importThreadKey(t.key);
    const res = await recipient.http.post('/api/relay/thread', { threadId: t.threadId, token: t.token });
    const m = res.json.messages[0];
    await assert.rejects(decryptWithKey(key, { iv: m.iv, ct: m.ciphertext }, contexts.message(t.threadId, 'recipient')), 'side is bound via AAD');
  });

  test('notifications are batched, go to the right person, and reveal neither sender nor content', async () => {
    const interval = ctx.cfg.messaging.notifyIntervalMinutes * 60_000;
    let window = Date.now() + interval; // start in a fresh digest window
    await ctx.app.relay.dispatchDigest({ at: Date.now() }); // flush flags raised by earlier tests
    await ctx.drain();
    ctx.mailer.outbox.length = 0;
    await santa.send('giving', 'Another secret question');
    await santa.send('giving', 'And one more');
    await ctx.app.relay.dispatchDigest({ at: window });
    await ctx.drain();
    const toRecipient = ctx.mailer.outbox.filter((m) => m.to === recipient.email);
    assert.equal(toRecipient.length, 1, 'two messages -> one batched notification');
    const mail = toRecipient[0];
    assert.match(mail.subject, /new Secret Santa message/);
    for (const field of [mail.subject, mail.html, mail.text]) {
      assert.ok(!field.includes(santa.name) && !field.includes(santa.email), 'sender identity not disclosed');
      assert.ok(!field.includes('secret question'), 'content not disclosed');
    }
    assert.ok(!ctx.mailer.outbox.some((m) => m.to === santa.email), 'sender is not notified of their own message');

    // Running the digest again (or a duplicate job) does not send again.
    await ctx.app.relay.dispatchDigest({ at: window });
    await ctx.drain();
    assert.equal(ctx.mailer.outbox.filter((m) => m.to === recipient.email).length, 1);

    // A message arriving after this window's email waits for the next window (never lost).
    await santa.send('giving', 'Late message');
    await ctx.app.relay.dispatchDigest({ at: window });
    await ctx.drain();
    assert.equal(ctx.mailer.outbox.filter((m) => m.to === recipient.email).length, 1, 'still one email in this window');
    window += interval;
    await ctx.app.relay.dispatchDigest({ at: window });
    await ctx.drain();
    assert.equal(ctx.mailer.outbox.filter((m) => m.to === recipient.email).length, 2, 'delivered in the next window');

    // Reply direction notifies the Santa with the "reply" template.
    await recipient.send('receiving', 'Thanks!');
    await ctx.app.relay.dispatchDigest({ at: window });
    await ctx.drain();
    const toSanta = ctx.mailer.outbox.filter((m) => m.to === santa.email);
    assert.equal(toSanta.length, 1);
    assert.match(toSanta[0].subject, /new reply/);
    assert.ok(!toSanta[0].text.includes('Thanks!'));
  });

  test('relay notifications are hidden from the admin delivery log', async () => {
    const log = await admin.get(`/api/admin/events/${event.id}/emails`);
    assert.ok(!log.json.emails.some((e) => e.template === 'new_message' || e.template === 'new_reply'));
  });

  test('message validation and rate limits', async () => {
    const t = outsider.assignment.giving;
    const tooBig = await outsider.http.post('/api/relay/send', {
      threadId: t.threadId,
      token: t.token,
      capsule: t.capsule,
      iv: 'AAAAAAAAAAAAAAAA',
      ciphertext: 'A'.repeat(9000),
    });
    assert.equal(tooBig.status, 400);
    const statuses = [];
    for (let i = 0; i < 22; i++) statuses.push((await outsider.send('giving', `msg ${i}`)).status);
    assert.ok(statuses.includes(429), `rate limit kicks in: ${statuses}`);
  });

  test('recipient can report a message; admin sees only an aggregate count', async () => {
    const thread = await recipient.readThread('receiving');
    const incoming = thread.messages.find((m) => !m.mine);
    const t = recipient.assignment.receiving;
    const own = thread.messages.find((m) => m.mine);
    assert.equal((await recipient.http.post('/api/relay/report', { threadId: t.threadId, token: t.token, messageId: own.id, reason: 'spam' })).status, 400);
    const ok = await recipient.http.post('/api/relay/report', { threadId: t.threadId, token: t.token, messageId: incoming.id, reason: 'inappropriate' });
    assert.equal(ok.status, 200);
    const dash = await admin.get(`/api/admin/events/${event.id}/dashboard`);
    assert.deepEqual(dash.json.stats.reports, { inappropriate: 1 });
  });

  test('wishlist is shared end-to-end with the Secret Santa only', async () => {
    const t = recipient.assignment.receiving;
    const key = await importThreadKey(t.key);
    const profile = await encryptWithKey(key, padJson({ likes: 'Board games' }, 256), contexts.profile(t.threadId));
    assert.equal((await recipient.http.post('/api/relay/profile', { threadId: t.threadId, token: t.token, profile })).status, 200);
    // The santa can read it…
    const seen = await santa.http.post('/api/relay/thread', { threadId: santa.assignment.giving.threadId, token: santa.assignment.giving.token });
    const pt = await decryptWithKey(key, seen.json.profile, contexts.profile(t.threadId));
    assert.deepEqual(unpadJson(pt), { likes: 'Board games' });
    // …but cannot overwrite it, and the server never stores it in plaintext.
    const g = santa.assignment.giving;
    assert.equal((await santa.http.post('/api/relay/profile', { threadId: g.threadId, token: g.token, profile })).status, 403);
    assert.ok(!JSON.stringify(await ctx.db('relay_threads').select('*')).includes('Board games'));
  });

  test('messaging closes when the event is completed or messaging is disabled', async () => {
    await admin.patch(`/api/admin/events/${event.id}`, { messagingEnabled: false });
    let res = await santa.send('giving', 'hello?');
    assert.equal(res.status, 409);
    await admin.patch(`/api/admin/events/${event.id}`, { messagingEnabled: true });
    await admin.post(`/api/admin/events/${event.id}/complete`);
    res = await santa.send('giving', 'hello?');
    assert.equal(res.status, 409);
    // Reading the history (and the assignment) still works after completion.
    assert.equal((await santa.readThread('giving')).status, 200);
    assert.equal((await santa.http.get('/api/me/assignment')).status, 200);
  });
});
