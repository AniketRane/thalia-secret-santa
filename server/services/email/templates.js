/**
 * Branded, mobile-friendly transactional email templates with plain-text fallbacks.
 *
 * PRIVACY: no template ever receives an assignment, a recipient name, a thread id or message
 * contents. Relay notifications only say that "a message is waiting".
 */

const C = {
  evergreen: '#123B2A',
  pine: '#1E5A3B',
  red: '#B8323C',
  gold: '#D6AD60',
  snow: '#FAFCF9',
  cream: '#F4F0E6',
  charcoal: '#202923',
  muted: '#5B6B61',
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const nl2br = (s) => escapeHtml(s).replace(/\n/g, '<br>');

export function formatDate(ms, timezone, withTime = true) {
  if (ms === null || ms === undefined) return null;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    dateStyle: 'full',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(new Date(Number(ms)));
}

export function formatBudget(event) {
  const cur = event.currency || 'INR';
  const fmt = (n) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);
  if (event.budget_min && event.budget_max) return `${fmt(event.budget_min)} – ${fmt(event.budget_max)}`;
  if (event.budget_max) return `Up to ${fmt(event.budget_max)}`;
  if (event.budget_min) return `From ${fmt(event.budget_min)}`;
  return null;
}

function button(href, label) {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 8px">
    <tr><td style="border-radius:999px;background:${C.red}">
      <a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 28px;font:600 16px/1.2 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(label)}</a>
    </td></tr>
  </table>`;
}

function detailsTable(rows) {
  const filtered = rows.filter(([, v]) => v);
  if (!filtered.length) return '';
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;background:${C.cream};border-radius:14px">
    ${filtered
      .map(
        ([k, v]) => `<tr>
      <td style="padding:10px 16px;font:600 13px/1.4 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${C.muted};width:38%;vertical-align:top">${escapeHtml(k)}</td>
      <td style="padding:10px 16px;font:15px/1.4 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${C.charcoal}">${escapeHtml(v)}</td>
    </tr>`,
      )
      .join('')}
  </table>`;
}

function layout({ preheader, heading, bodyHtml, org, footerNote }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:${C.snow};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.snow}">
<tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
    <tr><td style="background:${C.evergreen};border-radius:20px 20px 0 0;padding:28px 32px;text-align:left">
      <div style="font:600 12px/1 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:${C.gold}">&#10022; ${escapeHtml(org)}</div>
      <div style="font:700 26px/1.2 Georgia,'Times New Roman',serif;color:#ffffff;margin-top:10px">Thalia Secret Santa</div>
      <div style="font:14px/1.4 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#cfe0d5;margin-top:6px">A little mystery. A lot of Christmas cheer.</div>
    </td></tr>
    <tr><td style="height:4px;background:${C.red};font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="background:#ffffff;padding:32px;border-radius:0 0 20px 20px;box-shadow:0 8px 24px rgba(18,59,42,.08)">
      <h1 style="margin:0 0 16px;font:700 22px/1.3 Georgia,'Times New Roman',serif;color:${C.evergreen}">${escapeHtml(heading)}</h1>
      <div style="font:16px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${C.charcoal}">${bodyHtml}</div>
    </td></tr>
    <tr><td style="padding:20px 32px;text-align:center;font:12px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:${C.muted}">
      ${footerNote ? `${escapeHtml(footerNote)}<br>` : ''}
      Sent by Thalia Secret Santa for ${escapeHtml(org)}. Please don't reply to this automated email.
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

function textLayout(heading, lines, org) {
  return [
    `THALIA SECRET SANTA — ${org}`,
    '',
    heading,
    '='.repeat(Math.min(heading.length, 60)),
    '',
    ...lines,
    '',
    '--',
    `Sent by Thalia Secret Santa for ${org}.`,
  ].join('\n');
}

const p = (html) => `<p style="margin:0 0 14px">${html}</p>`;

/* --------------------------------------------------------------------------- builders */

function eventRows(event, tz) {
  return [
    ['Gift exchange', formatDate(event.exchange_at, tz)],
    ['Budget', formatBudget(event)],
    ['Venue', event.location],
  ];
}

export const templates = {
  invitation({ org, tz, participant, event, link, expiresHours }) {
    const subject = `You're invited: ${event.title}`;
    const heading = `Hello ${participant.name}, you're on the list!`;
    const bodyHtml =
      p(`Your Thalia Secret Santa adventure is ready! Verify your work email to join <strong>${escapeHtml(event.title)}</strong>.`) +
      (event.description ? p(nl2br(event.description)) : '') +
      detailsTable(eventRows(event, tz)) +
      button(link, 'Verify my email & join') +
      `<p style="margin:16px 0 0;font-size:13px;color:${C.muted}">This link is personal to you and expires in ${expiresHours} hours. If it has expired, you can request a new one from the sign-in page.</p>`;
    const text = textLayout(
      heading,
      [
        `Your Thalia Secret Santa adventure is ready! Verify your work email to join "${event.title}".`,
        event.description ? `\n${event.description}\n` : '',
        ...eventRows(event, tz)
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}: ${v}`),
        '',
        `Verify your email: ${link}`,
        '',
        `This link is personal to you and expires in ${expiresHours} hours.`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Verify your work email to join the exchange.', heading, bodyHtml, org }), text };
  },

  verified({ org, participant, event, link }) {
    const subject = `You're in — ${event.title}`;
    const heading = `Welcome aboard, ${participant.name}!`;
    const bodyHtml =
      p('Your email is verified and you are part of the exchange.') +
      p("We'll email you when the draw is ready. To come back any time, just sign in with your work email.") +
      button(link, 'Open Thalia Secret Santa');
    const text = textLayout(
      heading,
      [
        'Your email is verified and you are part of the exchange.',
        "We'll email you when the draw is ready. To come back any time, just sign in with your work email.",
        '',
        `Open the app: ${link}`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Your email is verified.', heading, bodyHtml, org }), text };
  },

  signin({ org, code, link, expiresMinutes }) {
    const subject = 'Your Thalia Secret Santa sign-in code';
    const heading = 'Sign in to Thalia Secret Santa';
    const bodyHtml =
      p('Use this code to sign in:') +
      `<div style="margin:8px 0 4px;font:700 32px/1.2 'SFMono-Regular',Consolas,monospace;letter-spacing:.2em;color:${C.evergreen}">${escapeHtml(code)}</div>` +
      button(link, 'Sign in with one click') +
      `<p style="margin:16px 0 0;font-size:13px;color:${C.muted}">The code and link expire in ${expiresMinutes} minutes. If you didn't ask to sign in, you can ignore this email.</p>`;
    const text = textLayout(
      heading,
      [
        `Your sign-in code: ${code}`,
        '',
        `Or sign in with this link: ${link}`,
        '',
        `The code and link expire in ${expiresMinutes} minutes. If you didn't ask to sign in, ignore this email.`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: `Your sign-in code is ${code}`, heading, bodyHtml, org }), text };
  },

  draw_ready({ org, tz, participant, event, link }) {
    const subject = `The draw is done — ${event.title}`;
    const heading = `${participant.name}, your recipient is waiting!`;
    const closes = formatDate(event.draw_closes_at, tz);
    const bodyHtml =
      p('The Secret Santa draw has been made. Sign in to unwrap the name of the person you will be buying a gift for.') +
      p('Your assignment is stored encrypted and opens only when you sign in — the organisers can’t see it.') +
      detailsTable([['Reveal by', closes], ...eventRows(event, tz)]) +
      button(link, 'Reveal my recipient');
    const text = textLayout(
      heading,
      [
        'The Secret Santa draw has been made. Sign in to unwrap the name of the person you will be buying a gift for.',
        'Your assignment is stored encrypted and opens only when you sign in — the organisers can’t see it.',
        closes ? `Reveal by: ${closes}` : '',
        '',
        `Reveal your recipient: ${link}`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Sign in to reveal your recipient.', heading, bodyHtml, org }), text };
  },

  reminder_verify({ org, tz, participant, event, link, expiresHours }) {
    const subject = `Reminder: join ${event.title}`;
    const heading = `Don't miss out, ${participant.name}!`;
    const bodyHtml =
      p(`You're invited to <strong>${escapeHtml(event.title)}</strong> but haven't verified your email yet. It takes less than a minute.`) +
      detailsTable(eventRows(event, tz)) +
      button(link, 'Verify my email & join') +
      `<p style="margin:16px 0 0;font-size:13px;color:${C.muted}">This link expires in ${expiresHours} hours.</p>`;
    const text = textLayout(
      heading,
      [
        `You're invited to "${event.title}" but haven't verified your email yet. It takes less than a minute.`,
        '',
        `Verify your email: ${link}`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Verify your email to join the exchange.', heading, bodyHtml, org }), text };
  },

  reminder_setup({ org, participant, event, link }) {
    const subject = `Reminder: finish joining ${event.title}`;
    const heading = `Almost there, ${participant.name}!`;
    const bodyHtml =
      p("Your email is verified, but you haven't finished setting up your secure key yet. You need it to be included in the draw.") +
      button(link, 'Finish joining');
    const text = textLayout(
      heading,
      [
        "Your email is verified, but you haven't finished setting up your secure key yet. You need it to be included in the draw.",
        '',
        `Finish joining: ${link}`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'One more step to join the draw.', heading, bodyHtml, org }), text };
  },

  reminder_reveal({ org, tz, participant, event, link }) {
    const subject = `Reminder: your Secret Santa recipient is waiting`;
    const heading = `${participant.name}, there's a name with your gift on it`;
    const closes = formatDate(event.draw_closes_at, tz);
    const bodyHtml =
      p("You haven't revealed your recipient yet. Sign in to find out who you'll be surprising this Christmas.") +
      detailsTable([['Reveal by', closes], ...eventRows(event, tz)]) +
      button(link, 'Reveal my recipient');
    const text = textLayout(
      heading,
      [
        "You haven't revealed your recipient yet. Sign in to find out who you'll be surprising this Christmas.",
        closes ? `Reveal by: ${closes}` : '',
        '',
        `Reveal your recipient: ${link}`,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Sign in to reveal your recipient.', heading, bodyHtml, org }), text };
  },

  // To the RECIPIENT, about a message from their (anonymous) Secret Santa.
  new_message({ org, link }) {
    const subject = 'You have a new Secret Santa message';
    const heading = 'Psst… a message is waiting for you';
    const bodyHtml =
      p('Your Secret Santa sent you an anonymous message. Sign in to read it and reply — your Santa stays a mystery.') +
      button(link, 'Read my message');
    const text = textLayout(
      heading,
      ['Your Secret Santa sent you an anonymous message. Sign in to read it and reply.', '', `Read it: ${link}`],
      org,
    );
    return {
      subject,
      html: layout({ preheader: 'Sign in to read it.', heading, bodyHtml, org, footerNote: 'Message contents are never included in email.' }),
      text,
    };
  },

  // To the SECRET SANTA, about a reply from their recipient.
  new_reply({ org, link }) {
    const subject = 'Your Secret Santa exchange has a new reply';
    const heading = 'Your recipient replied';
    const bodyHtml =
      p("The person you're buying a gift for has replied to you. Sign in to read it — they still don't know it's you.") +
      button(link, 'Read the reply');
    const text = textLayout(
      heading,
      ["The person you're buying a gift for has replied to you. Sign in to read it.", '', `Read it: ${link}`],
      org,
    );
    return {
      subject,
      html: layout({ preheader: 'Sign in to read it.', heading, bodyHtml, org, footerNote: 'Message contents are never included in email.' }),
      text,
    };
  },

  announcement({ org, participant, event, link, subject: subj, message }) {
    const subject = `${subj} — ${event.title}`;
    const heading = subj;
    const bodyHtml = p(`Hi ${escapeHtml(participant.name)},`) + p(nl2br(message)) + button(link, 'Open Thalia Secret Santa');
    const text = textLayout(heading, [`Hi ${participant.name},`, '', message, '', `Open the app: ${link}`], org);
    return { subject, html: layout({ preheader: subj, heading, bodyHtml, org }), text };
  },

  draw_reset({ org, participant, event, link }) {
    const subject = `Important: the draw for ${event.title} was reset`;
    const heading = 'The draw has been reset';
    const bodyHtml =
      p(`Hi ${escapeHtml(participant.name)}, the organisers had to reset the Secret Santa draw. Any previous assignment is no longer valid.`) +
      p("You'll get another email when the new draw is ready.") +
      button(link, 'Open Thalia Secret Santa');
    const text = textLayout(
      heading,
      [
        `Hi ${participant.name}, the organisers had to reset the Secret Santa draw. Any previous assignment is no longer valid.`,
        "You'll get another email when the new draw is ready.",
        '',
        link,
      ],
      org,
    );
    return { subject, html: layout({ preheader: 'Any previous assignment is no longer valid.', heading, bodyHtml, org }), text };
  },

  admin_password_reset({ org, admin, link, expiresMinutes }) {
    const subject = 'Reset your Thalia Secret Santa admin password';
    const heading = `Password reset for ${admin.name}`;
    const bodyHtml =
      p('Someone (hopefully you) asked to reset the admin password for Thalia Secret Santa.') +
      button(link, 'Choose a new password') +
      `<p style="margin:16px 0 0;font-size:13px;color:${C.muted}">This link expires in ${expiresMinutes} minutes and can be used once. If you didn't request it, ignore this email.</p>`;
    const text = textLayout(
      heading,
      ['Someone asked to reset the admin password for Thalia Secret Santa.', '', `Reset it: ${link}`, '', `Expires in ${expiresMinutes} minutes.`],
      org,
    );
    return { subject, html: layout({ preheader: 'Choose a new password.', heading, bodyHtml, org }), text };
  },

  test({ org, link }) {
    const subject = 'Thalia Secret Santa — email configuration test';
    const heading = 'Your email setup works!';
    const bodyHtml = p('This is a test email from Thalia Secret Santa. If you can read this, Resend is configured correctly.') + button(link, 'Open Thalia Secret Santa');
    const text = textLayout(heading, ['This is a test email from Thalia Secret Santa. Resend is configured correctly.', '', link], org);
    return { subject, html: layout({ preheader: 'Configuration test.', heading, bodyHtml, org }), text };
  },
};

export const TEMPLATE_NAMES = Object.keys(templates);

/** Templates that must never be listed in the admin delivery log (relay activity is private). */
export const PRIVATE_TEMPLATES = new Set(['new_message', 'new_reply', 'signin']);
