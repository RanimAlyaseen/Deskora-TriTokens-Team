import { badRequest } from '../http.js';
import { validate } from '../validate.js';
import { sendEmail } from '../mailer.js';
import {
  addMessage, createTicket, getOrgBySlug, getTicketByToken, listMessages, orgDto, ticketDto,
} from '../tickets.js';

function reopenToOpen(db, ticket, systemNote) {
  const ts = new Date().toISOString();
  db.prepare("UPDATE tickets SET status = 'open', resolved_at = NULL, updated_at = ? WHERE id = ?").run(ts, ticket.id);
  db.prepare('INSERT INTO messages (ticket_id, author_type, body, internal, created_at) VALUES (?, ?, ?, 1, ?)')
    .run(ticket.id, 'system', systemNote, ts);
}

function notifyAssignee(db, org, ticket, { subject, body }) {
  if (!ticket.assignee_id) return;
  const agent = db.prepare('SELECT email FROM users WHERE id = ?').get(ticket.assignee_id);
  if (agent) sendEmail(db, { orgId: org.id, to: agent.email, subject, body });
}

function portalTicketPayload(db, org, ticket) {
  return {
    org: orgDto(org),
    ticket: { ...ticketDto(ticket, { includeCustomerMeta: false }), email: ticket.email, name: ticket.name },
    messages: listMessages(db, ticket.id, { includeInternal: false }),
  };
}

/** Public, unauthenticated customer portal. Customers access tickets via an unguessable token link. */
export function registerPortalRoutes(router, { limiters }) {
  router.get('/api/portal/:slug', (ctx) => orgDto(getOrgBySlug(ctx.db, ctx.params.slug)));

  router.post('/api/portal/:slug/tickets', (ctx) => {
    limiters.portal(ctx.ip);
    const org = getOrgBySlug(ctx.db, ctx.params.slug);
    const data = validate(ctx.body, {
      email: { type: 'email', required: true },
      name: { type: 'string', max: 80, label: 'Name' },
      subject: { type: 'string', required: true, min: 3, max: 150, label: 'Subject' },
      description: { type: 'string', required: true, min: 10, max: 10000, label: 'Description' },
      category: { type: 'string', max: 60 },
      website: { type: 'string', max: 200 }, // honeypot — real users never fill this in
    });
    if (data.website) throw badRequest('Submission rejected');
    const ticket = createTicket(ctx.db, org, { ...data, source: 'portal' });
    return [201, { ticket: ticketDto(ticket, { includeToken: true, includeCustomerMeta: false }) }];
  });

  router.get('/api/portal/:slug/tickets/:token', (ctx) => {
    const org = getOrgBySlug(ctx.db, ctx.params.slug);
    const t = getTicketByToken(ctx.db, org.id, ctx.params.token);
    return portalTicketPayload(ctx.db, org, t);
  });

  router.post('/api/portal/:slug/tickets/:token/messages', (ctx) => {
    limiters.portal(ctx.ip);
    const org = getOrgBySlug(ctx.db, ctx.params.slug);
    const t = getTicketByToken(ctx.db, org.id, ctx.params.token);
    if (t.status === 'closed') throw badRequest('This ticket is closed. Please open a new request.');
    const { body } = validate(ctx.body, { body: { type: 'string', required: true, max: 10000, label: 'Message' } });
    addMessage(ctx.db, t, { authorType: 'customer', body });
    // A customer reply re-opens the conversation for the team.
    if (t.status !== 'open') {
      reopenToOpen(ctx.db, t, `Customer replied — status changed from ${t.status} to open`);
    }
    notifyAssignee(ctx.db, org, t, {
      subject: `[#${t.number}] New customer reply: ${t.subject}`,
      body: `${t.name || t.email} wrote:\n\n${body}\n`,
    });
    const updated = getTicketByToken(ctx.db, org.id, ctx.params.token);
    return [201, portalTicketPayload(ctx.db, org, updated)];
  });

  router.post('/api/portal/:slug/tickets/:token/reopen', (ctx) => {
    limiters.portal(ctx.ip);
    const org = getOrgBySlug(ctx.db, ctx.params.slug);
    const t = getTicketByToken(ctx.db, org.id, ctx.params.token);
    if (t.status === 'closed') throw badRequest('This ticket is closed. Please open a new request.');
    if (t.status !== 'resolved') throw badRequest('Only resolved tickets can be reopened.');
    const { reason } = validate(ctx.body || {}, { reason: { type: 'string', max: 10000, label: 'Reason' } });
    if (reason) addMessage(ctx.db, t, { authorType: 'customer', body: reason });
    reopenToOpen(
      ctx.db,
      t,
      reason
        ? 'Customer reopened resolved ticket with a reply — status changed from resolved to open'
        : 'Customer reopened resolved ticket — status changed from resolved to open',
    );
    notifyAssignee(ctx.db, org, t, {
      subject: `[#${t.number}] Ticket reopened: ${t.subject}`,
      body: reason
        ? `${t.name || t.email} reopened this resolved ticket and wrote:\n\n${reason}\n`
        : `${t.name || t.email} reopened this resolved ticket.\n`,
    });
    const updated = getTicketByToken(ctx.db, org.id, ctx.params.token);
    return portalTicketPayload(ctx.db, org, updated);
  });

  router.post('/api/portal/:slug/tickets/:token/rating', (ctx) => {
    const org = getOrgBySlug(ctx.db, ctx.params.slug);
    const t = getTicketByToken(ctx.db, org.id, ctx.params.token);
    if (!['resolved', 'closed'].includes(t.status)) throw badRequest('You can rate a ticket once it has been resolved');
    const data = validate(ctx.body, {
      rating: { type: 'int', required: true, min: 1, max: 5, label: 'Rating' },
      comment: { type: 'string', max: 2000 },
    });
    ctx.db.prepare('UPDATE tickets SET rating = ?, rating_comment = ? WHERE id = ?').run(data.rating, data.comment ?? null, t.id);
    return { ok: true, rating: data.rating };
  });
}
