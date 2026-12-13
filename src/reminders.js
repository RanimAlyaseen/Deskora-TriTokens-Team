import { config } from './config.js';
import { now } from './db.js';
import { sendEmail } from './mailer.js';

/**
 * Dispatch email reminders to active staff members for any follow-ups that are due
 * and have not yet been notified. Optionally scoped to a single organization.
 */
export function processDueReminders(db, { orgId = null } = {}) {
  const ts = now();
  const whereOrg = orgId ? 'AND t.org_id = ?' : '';
  const params = orgId ? [ts, orgId] : [ts];

  const rows = db
    .prepare(
      `SELECT f.ticket_id, f.user_id, f.due_at,
              t.org_id, t.number, t.subject, t.status, t.priority,
              u.name AS user_name, u.email AS user_email,
              o.name AS org_name
         FROM follow_ups f
         JOIN tickets t ON t.id = f.ticket_id
         JOIN users u ON u.id = f.user_id AND u.active = 1
         JOIN organizations o ON o.id = t.org_id
        WHERE f.due_at <= ? AND f.notified_at IS NULL ${whereOrg}
        ORDER BY f.due_at, t.number`,
    )
    .all(...params);

  const markNotified = db.prepare('UPDATE follow_ups SET notified_at = ? WHERE ticket_id = ? AND user_id = ?');
  let sent = 0;

  for (const r of rows) {
    const ticketUrl = `${config.appUrl}/app/tickets/${r.number}`;
    sendEmail(db, {
      orgId: r.org_id,
      to: r.user_email,
      subject: `[${r.org_name}] Follow-up reminder: #${r.number} ${r.subject}`,
      body:
        `Hi ${r.user_name},\n\n` +
        `This is an automated reminder for ticket #${r.number}: "${r.subject}" (${r.status}, ${r.priority} priority).\n` +
        `Scheduled due time: ${r.due_at}\n\n` +
        `Open ticket: ${ticketUrl}\n`,
    });
    markNotified.run(ts, r.ticket_id, r.user_id);
    sent += 1;
  }

  return { sent };
}
