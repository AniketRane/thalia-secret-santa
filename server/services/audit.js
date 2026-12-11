import { now, iso } from '../db/index.js';

/**
 * Admin audit log. Metadata is filtered through an allow-list so that confidential values
 * (assignments, thread ids, message contents, tokens) can never be written here by accident.
 */
const ALLOWED_META = new Set([
  'count',
  'imported',
  'skipped',
  'fields',
  'type',
  'audience',
  'subject',
  'status',
  'from',
  'to',
  'participantCount',
  'generation',
  'reason',
  'template',
]);

const SAFE_VALUE = (v) =>
  v === null ||
  typeof v === 'number' ||
  typeof v === 'boolean' ||
  (typeof v === 'string' && v.length <= 200) ||
  (Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length <= 40));

export function sanitizeAuditMeta(meta = {}) {
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    if (ALLOWED_META.has(k) && SAFE_VALUE(v)) out[k] = v;
  }
  return out;
}

export async function audit(db, { adminId = null, eventId = null, action, targetType = null, targetId = null, meta }) {
  await db('audit_logs').insert({
    admin_id: adminId,
    event_id: eventId,
    action,
    target_type: targetType,
    target_id: targetId,
    metadata: JSON.stringify(sanitizeAuditMeta(meta)),
    created_at: now(),
  });
}

const DESCRIPTIONS = {
  'event.created': 'Created the event',
  'event.updated': 'Updated event settings',
  'event.opened': 'Opened the event and sent invitations',
  'event.completed': 'Marked the event as completed',
  'participant.added': 'Added a participant',
  'participant.updated': 'Updated a participant',
  'participant.removed': 'Removed a participant',
  'participant.restored': 'Restored a participant',
  'participant.invite_resent': 'Resent an invitation',
  'participants.imported': 'Imported participants from CSV',
  'participants.exported': 'Exported participant statuses',
  'draw.completed': 'Ran the Secret Santa draw',
  'draw.failed': 'A draw attempt failed',
  'draw.reset': 'Reset the draw',
  'draw.ready_notified': 'Emailed participants that the draw is ready',
  'reminders.sent': 'Sent reminders',
  'announcement.sent': 'Sent an announcement',
  'admin.mfa_enabled': 'Enabled two-factor authentication',
  'admin.mfa_disabled': 'Disabled two-factor authentication',
  'admin.password_changed': 'Changed password',
  'admin.email_test': 'Sent a test email',
};

export async function recentActivity(db, eventId, limit = 15) {
  const rows = await db('audit_logs as a')
    .leftJoin('admins as ad', 'ad.id', 'a.admin_id')
    .leftJoin('participants as p', function joinTarget() {
      this.on('p.id', '=', 'a.target_id').andOn('a.target_type', '=', db.raw('?', ['participant']));
    })
    .where('a.event_id', eventId)
    .orderBy('a.id', 'desc')
    .limit(limit)
    .select('a.id', 'a.action', 'a.metadata', 'a.created_at', 'ad.name as admin_name', 'p.name as target_name');
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    description: DESCRIPTIONS[r.action] ?? r.action,
    adminName: r.admin_name ?? 'System',
    targetName: r.target_name ?? null,
    meta: safeParse(r.metadata),
    at: iso(r.created_at),
  }));
}

function safeParse(s) {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}
