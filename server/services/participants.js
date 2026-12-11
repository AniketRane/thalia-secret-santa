import { iso, asBool, now } from '../db/index.js';

/**
 * Admin-facing participant view. This is an explicit allow-list: it contains operational status
 * only. There is intentionally no field that could carry assignment, thread or message data.
 */
export function adminParticipantView(p, { keyReady, invitation }) {
  const verified = Boolean(p.verified_at);
  const included = asBool(p.included_in_draw);
  const revealed = asBool(p.has_revealed);
  let stage;
  if (p.status === 'removed') stage = 'removed';
  else if (revealed) stage = 'drawn';
  else if (included) stage = 'not_drawn';
  else if (keyReady && verified) stage = 'ready';
  else if (verified) stage = 'verified';
  else stage = 'invited';
  return {
    id: p.id,
    name: p.name,
    email: p.email,
    status: p.status,
    stage,
    verified,
    verifiedAt: iso(p.verified_at),
    keyReady: Boolean(keyReady),
    includedInDraw: included,
    hasDrawn: revealed,
    invitedAt: iso(p.invited_at),
    inviteCount: p.invite_count,
    lastReminderAt: iso(p.last_reminder_at),
    invitation: invitation
      ? { status: invitation.status, errorCode: invitation.last_error_code, sentAt: iso(invitation.sent_at), queuedAt: iso(invitation.created_at) }
      : null,
  };
}

/** Loads all participants of an event with key readiness and latest invitation delivery status. */
export async function loadAdminParticipants(db, eventId) {
  const people = await db('participants').where({ event_id: eventId }).orderBy('name', 'asc');
  const ids = people.map((p) => p.id);
  if (!ids.length) return [];
  const keys = await db('participant_keys').whereIn('participant_id', ids).whereNull('revoked_at').select('participant_id');
  const keySet = new Set(keys.map((k) => k.participant_id));
  const invites = await db('email_notifications')
    .whereIn('participant_id', ids)
    .whereIn('template', ['invitation', 'reminder_verify'])
    .orderBy('id', 'asc')
    .select('participant_id', 'status', 'last_error_code', 'sent_at', 'created_at');
  const latest = new Map();
  for (const inv of invites) latest.set(inv.participant_id, inv);
  return people.map((p) => adminParticipantView(p, { keyReady: keySet.has(p.id), invitation: latest.get(p.id) }));
}

export async function eventStats(db, event) {
  const list = await loadAdminParticipants(db, event.id);
  const active = list.filter((p) => p.status === 'active');
  const drawn = event.status === 'drawn' || event.status === 'completed';
  const included = active.filter((p) => p.includedInDraw);
  const revealed = included.filter((p) => p.hasDrawn).length;
  const reports = await db('relay_reports').where({ event_id: event.id }).groupBy('reason').select('reason').count({ c: '*' });
  const failed = active.filter((p) => p.invitation?.status === 'failed').length;
  return {
    invited: active.length,
    verified: active.filter((p) => p.verified).length,
    ready: active.filter((p) => p.verified && p.keyReady).length,
    drawn: revealed,
    yetToDraw: drawn ? included.length - revealed : active.filter((p) => p.verified && p.keyReady).length,
    includedInDraw: drawn ? included.length : 0,
    removed: list.length - active.length,
    invitationFailures: failed,
    reports: Object.fromEntries(reports.map((r) => [r.reason, Number(r.c)])),
  };
}

export async function queueInvitation({ db, email, participant, eventId }) {
  const count = participant.invite_count + 1;
  const res = await email.queue({
    template: 'invitation',
    to: participant.email,
    eventId,
    participantId: participant.id,
    idempotencyKey: `invite:${participant.id}:${count}`,
  });
  if (!res.duplicate) {
    await db('participants').where({ id: participant.id }).update({ invited_at: now(), invite_count: count, updated_at: now() });
  }
  return res;
}
