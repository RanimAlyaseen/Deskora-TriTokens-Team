import { badRequest } from '../http.js';
import { validate } from '../validate.js';
import { sendEmail } from '../mailer.js';
import {
  addMessage, createTicket, getOrgBySlug, getTicketByToken, listMessages, orgDto, ticketDto,
} from '../tickets.js';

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
    return {
      org: orgDto(org),
      ticket: { ...ticketDto(t, { includeCustomerMeta: false }), email: t.email, name: t.name },
      messages: listMessages(ctx.db, t.id, { includeInternal: false }),
    };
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
      ctx.db.prepare("UPDATE tickets SET status = 'open', resolved_at = NULL WHERE id = ?").run(t.id);
      ctx.db.prepare('INSERT INTO messages (ticket_id, author_type, body, internal) VALUES (?, ?, ?, 1)')
        .run(t.id, 'system', `Customer replied — status changed from ${t.status} to open`);
    }
    if (t.assignee_id) {
      const agent = ctx.db.prepare('SELECT email FROM users WHERE id = ?').get(t.assignee_id);
      if (agent) {
        sendEmail(ctx.db, {
          orgId: org.id,
          to: agent.email,
          subject: `[#${t.number}] New customer reply: ${t.subject}`,
          body: `${t.name || t.email} wrote:\n\n${body}\n`,
        });
      }
    }
    return [201, { messages: listMessages(ctx.db, t.id, { includeInternal: false }) }];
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
