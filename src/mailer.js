import { config } from './config.js';

/**
 * Email delivery. Messages are written to the `outbox` table (visible to admins under
 * Settings → Email log) and printed to the console. Swap `deliver` for an SMTP / provider
 * call (Postmark, SES, Resend...) in production.
 */
export function sendEmail(db, { orgId = null, to, subject, body }) {
  db.prepare('INSERT INTO outbox (org_id, to_email, subject, body) VALUES (?, ?, ?, ?)').run(orgId, to, subject, body);
  if (config.logEmails) {
    console.log(`\n📧  To: ${to}\n    Subject: ${subject}\n    ${body.split('\n').join('\n    ')}\n`);
  }
}

export const portalTicketUrl = (slug, token) => `${config.appUrl}/portal/${slug}/t/${token}`;
