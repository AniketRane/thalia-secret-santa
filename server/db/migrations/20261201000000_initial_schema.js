/**
 * Initial schema.
 *
 * PRIVACY NOTE: there is deliberately NO table that links a giver to a recipient.
 *  - `encrypted_assignments` holds one opaque ciphertext per participant, readable only with
 *    that participant's private key (which the server never holds in usable form).
 *  - `relay_threads` contain no participant ids at all — only hashes of bearer tokens that are
 *    delivered inside the encrypted assignments.
 *
 * All timestamps are epoch milliseconds (BIGINT) for portability across SQLite/MySQL/PostgreSQL.
 */

export async function up(knex) {
  await knex.schema.createTable('admins', (t) => {
    t.increments('id').primary();
    t.string('email', 254).notNullable().unique();
    t.string('name', 120).notNullable();
    t.string('password_hash', 255).notNullable();
    t.text('totp_secret_enc').nullable();
    t.text('totp_pending_secret_enc').nullable();
    t.boolean('totp_enabled').notNullable().defaultTo(false);
    t.bigInteger('totp_last_step').nullable();
    t.integer('failed_login_count').notNullable().defaultTo(0);
    t.bigInteger('locked_until').nullable();
    t.bigInteger('last_login_at').nullable();
    t.bigInteger('created_at').notNullable();
    t.bigInteger('updated_at').notNullable();
  });

  await knex.schema.createTable('admin_password_resets', (t) => {
    t.increments('id').primary();
    t.integer('admin_id').unsigned().notNullable().references('id').inTable('admins').onDelete('CASCADE');
    t.string('token_hash', 64).notNullable().unique();
    t.bigInteger('expires_at').notNullable();
    t.bigInteger('used_at').nullable();
    t.bigInteger('created_at').notNullable();
  });

  await knex.schema.createTable('events', (t) => {
    t.increments('id').primary();
    t.string('title', 120).notNullable();
    t.string('organisation_name', 120).notNullable();
    t.text('description').nullable();
    t.string('status', 16).notNullable().defaultTo('draft'); // draft | open | drawn | completed
    t.bigInteger('draw_opens_at').nullable();
    t.bigInteger('draw_closes_at').nullable();
    t.bigInteger('exchange_at').nullable();
    t.integer('budget_min').nullable();
    t.integer('budget_max').nullable();
    t.string('currency', 3).notNullable().defaultTo('INR');
    t.text('guidelines').nullable();
    t.string('location', 200).nullable();
    t.boolean('messaging_enabled').notNullable().defaultTo(true);
    t.boolean('wishlist_enabled').notNullable().defaultTo(true);
    // Draw bookkeeping — aggregate only, never the result.
    t.string('draw_state', 16).notNullable().defaultTo('none'); // none | in_progress | complete
    t.string('draw_lock', 64).nullable();
    t.bigInteger('draw_started_at').nullable();
    t.integer('draw_generation').notNullable().defaultTo(0);
    t.bigInteger('drawn_at').nullable();
    t.integer('drawn_participant_count').nullable();
    t.bigInteger('draw_ready_notified_at').nullable();
    t.bigInteger('opened_at').nullable();
    t.bigInteger('completed_at').nullable();
    t.integer('created_by').unsigned().nullable().references('id').inTable('admins').onDelete('SET NULL');
    t.bigInteger('created_at').notNullable();
    t.bigInteger('updated_at').notNullable();
  });

  await knex.schema.createTable('participants', (t) => {
    t.increments('id').primary();
    t.integer('event_id').unsigned().notNullable().references('id').inTable('events').onDelete('CASCADE');
    t.string('name', 120).notNullable();
    t.string('email', 254).notNullable();
    t.string('status', 16).notNullable().defaultTo('active'); // active | removed
    t.bigInteger('verified_at').nullable();
    t.bigInteger('invited_at').nullable();
    t.integer('invite_count').notNullable().defaultTo(0);
    t.bigInteger('last_reminder_at').nullable();
    t.boolean('included_in_draw').notNullable().defaultTo(false);
    t.boolean('has_revealed').notNullable().defaultTo(false); // deliberately no timestamp (timing side channel)
    t.boolean('message_notifications').notNullable().defaultTo(true);
    // Transient "you have a new message" flags, cleared when the batched digest is queued.
    t.boolean('notify_from_santa').notNullable().defaultTo(false);
    t.boolean('notify_from_recipient').notNullable().defaultTo(false);
    t.text('wishlist_sealed').nullable(); // sealed to the participant's OWN public key
    t.bigInteger('created_at').notNullable();
    t.bigInteger('updated_at').notNullable();
    t.unique(['event_id', 'email']);
    t.index(['event_id', 'status']);
  });

  await knex.schema.createTable('participant_keys', (t) => {
    t.increments('id').primary();
    t.integer('participant_id').unsigned().notNullable().references('id').inTable('participants').onDelete('CASCADE');
    t.integer('key_version').notNullable();
    t.string('key_id', 32).notNullable();
    t.string('algorithm', 64).notNullable();
    t.text('public_key').notNullable();
    t.text('wrapped_private_key').notNullable(); // encrypted under a per-participant secret derived from APP_KEY (see services/keys.js)
    t.bigInteger('created_at').notNullable();
    t.bigInteger('revoked_at').nullable();
    t.unique(['participant_id', 'key_version']);
  });

  await knex.schema.createTable('verification_tokens', (t) => {
    t.increments('id').primary();
    t.string('purpose', 16).notNullable(); // invite | signin
    t.integer('participant_id').unsigned().nullable().references('id').inTable('participants').onDelete('CASCADE');
    t.string('email', 254).notNullable();
    t.string('token_hash', 64).notNullable().unique();
    t.string('code_hash', 64).nullable();
    t.integer('attempts').notNullable().defaultTo(0);
    t.bigInteger('expires_at').notNullable();
    t.bigInteger('used_at').nullable();
    t.bigInteger('created_at').notNullable();
    t.index(['email', 'purpose']);
  });

  await knex.schema.createTable('sessions', (t) => {
    t.string('id', 64).primary(); // HMAC of the cookie token; the token itself is never stored
    t.string('kind', 16).notNullable(); // admin | participant
    t.integer('admin_id').unsigned().nullable().references('id').inTable('admins').onDelete('CASCADE');
    t.boolean('mfa_pending').notNullable().defaultTo(false);
    t.string('participant_email', 254).nullable();
    t.integer('participant_id').unsigned().nullable().references('id').inTable('participants').onDelete('CASCADE');
    t.bigInteger('created_at').notNullable();
    t.bigInteger('expires_at').notNullable();
    // No last-seen timestamp on purpose: it would create a timing side channel against relay activity.
  });

  await knex.schema.createTable('encrypted_assignments', (t) => {
    t.increments('id').primary();
    t.integer('event_id').unsigned().notNullable().references('id').inTable('events').onDelete('CASCADE');
    t.integer('participant_id').unsigned().notNullable().references('id').inTable('participants').onDelete('CASCADE');
    t.integer('draw_generation').notNullable();
    t.string('key_id', 32).notNullable();
    t.text('envelope').notNullable();
    t.bigInteger('created_at').notNullable();
    t.unique(['participant_id', 'draw_generation']);
  });

  await knex.schema.createTable('relay_threads', (t) => {
    t.string('id', 32).primary(); // random; inserted in shuffled order
    t.integer('event_id').unsigned().notNullable().references('id').inTable('events').onDelete('CASCADE');
    t.integer('draw_generation').notNullable();
    t.string('santa_token_hash', 64).notNullable().unique();
    t.string('recipient_token_hash', 64).notNullable().unique();
    t.text('recipient_profile').nullable(); // wishlist, encrypted with the thread key (E2E)
    t.integer('profile_version').notNullable().defaultTo(0);
    t.bigInteger('created_at').notNullable();
  });

  await knex.schema.createTable('relay_messages', (t) => {
    t.increments('id').primary();
    t.string('thread_id', 32).notNullable().references('id').inTable('relay_threads').onDelete('CASCADE');
    t.string('sender_side', 16).notNullable(); // santa | recipient
    t.text('iv').notNullable();
    t.text('ciphertext').notNullable(); // encrypted client-side with the thread key
    t.bigInteger('created_at').notNullable();
    t.bigInteger('read_at').nullable();
    t.index(['thread_id', 'id']);
  });

  await knex.schema.createTable('relay_reports', (t) => {
    t.increments('id').primary();
    t.integer('event_id').unsigned().notNullable().references('id').inTable('events').onDelete('CASCADE');
    t.integer('message_id').unsigned().nullable().references('id').inTable('relay_messages').onDelete('SET NULL');
    t.string('reason', 32).notNullable();
    t.bigInteger('created_at').notNullable();
  });

  await knex.schema.createTable('email_notifications', (t) => {
    t.increments('id').primary();
    t.integer('event_id').unsigned().nullable().references('id').inTable('events').onDelete('CASCADE');
    t.integer('participant_id').unsigned().nullable().references('id').inTable('participants').onDelete('SET NULL');
    t.integer('admin_id').unsigned().nullable().references('id').inTable('admins').onDelete('SET NULL');
    t.string('to_email', 254).notNullable();
    t.string('template', 48).notNullable();
    // operational = visible to admins; private = relay notifications, never shown to admins
    t.string('visibility', 16).notNullable().defaultTo('operational');
    t.text('params').nullable(); // non-secret template parameters only (never tokens)
    t.string('idempotency_key', 191).notNullable().unique();
    t.string('status', 16).notNullable().defaultTo('queued'); // queued | sending | sent | failed
    t.string('provider_message_id', 128).nullable();
    t.integer('attempts').notNullable().defaultTo(0);
    t.string('last_error_code', 64).nullable();
    t.bigInteger('created_at').notNullable();
    t.bigInteger('updated_at').notNullable();
    t.bigInteger('sent_at').nullable();
    t.index(['event_id', 'visibility']);
    t.index(['participant_id', 'template']);
  });

  await knex.schema.createTable('jobs', (t) => {
    t.increments('id').primary();
    t.string('type', 48).notNullable();
    t.text('payload').notNullable(); // ids only — never tokens, names or mappings
    t.string('idempotency_key', 191).nullable().unique();
    t.string('status', 16).notNullable().defaultTo('pending'); // pending | running | done | failed
    t.integer('attempts').notNullable().defaultTo(0);
    t.integer('max_attempts').notNullable().defaultTo(6);
    t.bigInteger('run_at').notNullable();
    t.bigInteger('locked_at').nullable();
    t.string('locked_by', 64).nullable();
    t.string('last_error', 255).nullable();
    t.bigInteger('created_at').notNullable();
    t.bigInteger('updated_at').notNullable();
    t.index(['status', 'run_at']);
  });

  await knex.schema.createTable('audit_logs', (t) => {
    t.increments('id').primary();
    t.integer('admin_id').unsigned().nullable().references('id').inTable('admins').onDelete('SET NULL');
    t.integer('event_id').unsigned().nullable().references('id').inTable('events').onDelete('CASCADE');
    t.string('action', 64).notNullable();
    t.string('target_type', 32).nullable();
    t.integer('target_id').nullable();
    t.text('metadata').nullable(); // allow-listed keys only, see services/audit.js
    t.bigInteger('created_at').notNullable();
    t.index(['event_id', 'id']);
  });

  await knex.schema.createTable('dev_mailbox', (t) => {
    t.increments('id').primary();
    t.string('to_email', 254).notNullable();
    t.string('subject', 255).notNullable();
    t.text('html').notNullable();
    t.text('text').notNullable();
    t.bigInteger('created_at').notNullable();
  });
}

export async function down(knex) {
  for (const table of [
    'dev_mailbox',
    'audit_logs',
    'jobs',
    'email_notifications',
    'relay_reports',
    'relay_messages',
    'relay_threads',
    'encrypted_assignments',
    'sessions',
    'verification_tokens',
    'participant_keys',
    'participants',
    'events',
    'admin_password_resets',
    'admins',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
}
