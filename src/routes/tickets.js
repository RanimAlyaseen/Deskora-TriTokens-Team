import { badRequest } from '../http.js';
import { requireUser } from '../auth.js';
import { validate } from '../validate.js';
import { generateDraft } from '../ai-draft.js';
import { analyzeSentiment } from '../ai-sentiment.js';
import { summarizeTicket } from '../ai-summary.js';
import { translateReplyToLanguage, translateTicketToEnglish } from '../ai-translate.js';
import { sendEmail, portalTicketUrl } from '../mailer.js';
import {
  PRIORITIES, STATUSES, addMessage, createTicket, getTicketByNumber, listMessages, queryTickets, ticketDto, updateTicket,
} from '../tickets.js';

const getOrg = (ctx) => ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.orgId);

function latestCustomerMessage(db, ticket) {
  const latest = db.prepare(`SELECT body FROM messages
    WHERE ticket_id = ? AND author_type = 'customer' AND internal = 0 ORDER BY id DESC LIMIT 1`).get(ticket.id);
  return latest?.body ?? ticket.description;
}

function ticketDetail(ctx, number) {
  const t = getTicketByNumber(ctx.db, ctx.user.orgId, number);
  const org = getOrg(ctx);
  const history = ctx.db
    .prepare('SELECT number, subject, status, created_at FROM tickets WHERE org_id = ? AND email = ? AND id != ? ORDER BY created_at DESC LIMIT 5')
    .all(ctx.user.orgId, t.email, t.id)
    .map((r) => ({ number: r.number, subject: r.subject, status: r.status, createdAt: r.created_at }));
  return {
    ticket: ticketDto(t),
    followUpAt: ctx.db.prepare('SELECT due_at FROM follow_ups WHERE ticket_id = ? AND user_id = ?')
      .get(t.id, ctx.user.id)?.due_at ?? null,
    customerUrl: portalTicketUrl(org.slug, t.public_token),
    messages: listMessages(ctx.db, t.id, { includeInternal: true }),
    customerHistory: history,
  };
}

/** Authenticated agent workspace: queue, ticket detail, replies, stats. */
export function registerTicketRoutes(router) {
  router.get('/api/follow-ups/due', requireUser, ({ db, user }) => ({
    reminders: db.prepare(`SELECT t.number, t.subject, f.due_at AS dueAt FROM follow_ups f
      JOIN tickets t ON t.id = f.ticket_id WHERE f.user_id = ? AND t.org_id = ? AND f.due_at <= ?
      ORDER BY f.due_at, t.number`).all(user.id, user.orgId, new Date().toISOString()),
  }));

  router.post('/api/tickets/:number/follow-up', requireUser, ctx => {
    const t = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    const dueAt = ctx.body?.dueAt;
    const date = typeof dueAt === 'string' ? new Date(dueAt) : new Date(NaN);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== dueAt) throw badRequest('Choose a valid date and time.');
    ctx.db.prepare(`INSERT INTO follow_ups (ticket_id, user_id, due_at, notified_at) VALUES (?, ?, ?, NULL)
      ON CONFLICT(ticket_id, user_id) DO UPDATE SET due_at = excluded.due_at, notified_at = NULL`).run(t.id, ctx.user.id, dueAt);
    return { dueAt };
  });

  router.delete('/api/tickets/:number/follow-up', requireUser, ctx => {
    const t = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    ctx.db.prepare('DELETE FROM follow_ups WHERE ticket_id = ? AND user_id = ?').run(t.id, ctx.user.id);
    return { dueAt: null };
  });

  router.get('/api/reply-templates', requireUser, ({ db, user }) => ({
    templates: db.prepare('SELECT id, name, body FROM reply_templates WHERE org_id = ? ORDER BY name COLLATE NOCASE, id')
      .all(user.orgId),
  }));

  router.post('/api/reply-templates', requireUser, ({ db, user, body }) => {
    const { name, body: message } = validate(body, {
      name: { type: 'string', required: true, max: 80, label: 'Name' },
      body: { type: 'string', required: true, max: 10000, label: 'Message' },
    });
    const template = db.prepare('INSERT INTO reply_templates (org_id, name, body) VALUES (?, ?, ?) RETURNING id, name, body')
      .get(user.orgId, name, message);
    return [201, { template }];
  });

  router.get('/api/tickets', requireUser, (ctx) => {
    const q = Object.fromEntries(ctx.query);
    return queryTickets(ctx.db, ctx.user.orgId, { ...q, q: q.q?.trim()?.slice(0, 100), userId: ctx.user.id });
  });

  router.post('/api/tickets', requireUser, (ctx) => {
    const data = validate(ctx.body, {
      email: { type: 'email', required: true },
      name: { type: 'string', max: 80 },
      subject: { type: 'string', required: true, min: 3, max: 150, label: 'Subject' },
      description: { type: 'string', required: true, min: 1, max: 10000, label: 'Description' },
      category: { type: 'string', max: 60 },
      priority: { type: 'enum', values: PRIORITIES },
    });
    const t = createTicket(ctx.db, getOrg(ctx), { ...data, source: 'agent' });
    ctx.db.prepare('INSERT INTO messages (ticket_id, author_type, body, internal) VALUES (?, ?, ?, 1)')
      .run(t.id, 'system', `${ctx.user.name} created this ticket on behalf of the customer`);
    return [201, ticketDetail(ctx, t.number)];
  });

  router.get('/api/tickets/:number', requireUser, (ctx) => ticketDetail(ctx, ctx.params.number));

  router.post('/api/tickets/:number/ai-draft', requireUser, (ctx) => {
    const ticket = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    return generateDraft(ticket.subject, latestCustomerMessage(ctx.db, ticket));
  });

  router.post('/api/tickets/:number/ai-sentiment', requireUser, (ctx) => {
    const ticket = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    return analyzeSentiment(ticket.subject, latestCustomerMessage(ctx.db, ticket));
  });

  router.post('/api/tickets/:number/ai-summary', requireUser, (ctx) => {
    const ticket = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    const messages = ctx.db.prepare(`SELECT author_type AS role, body FROM messages
      WHERE ticket_id = ? AND internal = 0 AND author_type IN ('customer', 'agent')
      ORDER BY id DESC LIMIT 12`).all(ticket.id).reverse();
    return summarizeTicket(ticket.subject, ticket.description, messages);
  });

  router.post('/api/tickets/:number/ai-translate', requireUser, (ctx) => {
    const ticket = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    const { direction = 'to-english' } = validate(ctx.body ?? {}, {
      direction: { type: 'enum', values: ['to-english', 'to-customer'] },
    });
    if (direction === 'to-customer') {
      const { text, targetLanguage } = validate(ctx.body ?? {}, {
        text: { type: 'string', required: true, min: 1, max: 10000, label: 'Reply' },
        targetLanguage: { type: 'string', required: true, min: 1, max: 80, label: 'Target language' },
      });
      return translateReplyToLanguage(text, targetLanguage);
    }
    return translateTicketToEnglish(ticket.subject, latestCustomerMessage(ctx.db, ticket));
  });

  router.patch('/api/tickets/:number', requireUser, (ctx) => {
    const data = validate(ctx.body, {
      status: { type: 'enum', values: STATUSES },
      priority: { type: 'enum', values: PRIORITIES },
      assigneeId: { type: 'int', min: 1 },
      category: { type: 'string', max: 60 },
    });
    const t = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    const org = getOrg(ctx);
    const changed = updateTicket(ctx.db, t, data, ctx.user.name);
    if (changed && data.status === 'resolved' && t.status !== 'resolved') {
      sendEmail(ctx.db, {
        orgId: org.id,
        to: t.email,
        subject: `[${org.name}] Your request #${t.number} has been resolved`,
        body:
          `Hi ${t.name || 'there'},\n\nWe've marked your request "${t.subject}" as resolved.\n` +
          `If anything is still not right, just reply on the ticket page and we'll pick it back up.\n` +
          `We'd love to hear how we did - you can rate our help here:\n${portalTicketUrl(org.slug, t.public_token)}\n`,
      });
    }
    return ticketDetail(ctx, t.number);
  });

  router.post('/api/tickets/:number/messages', requireUser, (ctx) => {
    const data = validate(ctx.body, {
      body: { type: 'string', required: true, max: 10000, label: 'Message' },
      internal: { type: 'bool' },
      status: { type: 'enum', values: STATUSES },
    });
    const t = getTicketByNumber(ctx.db, ctx.user.orgId, ctx.params.number);
    const org = getOrg(ctx);
    addMessage(ctx.db, t, { authorType: 'agent', authorId: ctx.user.id, body: data.body, internal: data.internal });
    if (!data.internal) {
      sendEmail(ctx.db, {
        orgId: org.id,
        to: t.email,
        subject: `Re: [${org.name}] #${t.number} ${t.subject}`,
        body: `${ctx.user.name} from ${org.name} replied:\n\n${data.body}\n\nReply here: ${portalTicketUrl(org.slug, t.public_token)}\n`,
      });
    }
    const fresh = getTicketByNumber(ctx.db, ctx.user.orgId, t.number);
    const changes = {};
    if (data.status) changes.status = data.status;
    // Auto-assign an unassigned ticket to the first agent who replies publicly.
    if (!data.internal && !fresh.assignee_id) changes.assigneeId = ctx.user.id;
    if (Object.keys(changes).length) updateTicket(ctx.db, fresh, changes, ctx.user.name);
    return [201, ticketDetail(ctx, t.number)];
  });

  router.get('/api/stats', requireUser, (ctx) => {
    const { db } = ctx;
    const orgId = ctx.user.orgId;
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const one = (sql, ...p) => db.prepare(sql).get(orgId, ...p);
    const byStatus = { open: 0, pending: 0, resolved: 0, closed: 0 };
    for (const r of db.prepare('SELECT status, COUNT(*) AS c FROM tickets WHERE org_id = ? GROUP BY status').all(orgId)) byStatus[r.status] = r.c;
    const byPriority = { low: 0, normal: 0, high: 0, urgent: 0 };
    for (const r of db.prepare(`SELECT priority, COUNT(*) AS c FROM tickets WHERE org_id = ? AND status IN ('open','pending') GROUP BY priority`).all(orgId)) byPriority[r.priority] = r.c;

    const daily = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5);
      const key = d.toISOString().slice(0, 10);
      daily.push({ date: key, created: 0, resolved: 0 });
    }
    const since = daily[0].date;
    for (const r of db.prepare(`SELECT substr(created_at,1,10) AS d, COUNT(*) AS c FROM tickets WHERE org_id = ? AND created_at >= ? GROUP BY d`).all(orgId, since)) {
      const e = daily.find((x) => x.date === r.d); if (e) e.created = r.c;
    }
    for (const r of db.prepare(`SELECT substr(resolved_at,1,10) AS d, COUNT(*) AS c FROM tickets WHERE org_id = ? AND resolved_at >= ? GROUP BY d`).all(orgId, since)) {
      const e = daily.find((x) => x.date === r.d); if (e) e.resolved = r.c;
    }

    const frt = one(`SELECT AVG((julianday(first_response_at) - julianday(created_at)) * 24 * 60) AS m FROM tickets WHERE org_id = ? AND first_response_at IS NOT NULL AND created_at >= ?`, weekAgo).m;
    const csat = one('SELECT AVG(rating) AS a, COUNT(rating) AS n FROM tickets WHERE org_id = ? AND rating IS NOT NULL');
    return {
      byStatus,
      byPriority,
      daily,
      newThisWeek: one('SELECT COUNT(*) AS c FROM tickets WHERE org_id = ? AND created_at >= ?', weekAgo).c,
      resolvedThisWeek: one('SELECT COUNT(*) AS c FROM tickets WHERE org_id = ? AND resolved_at >= ?', weekAgo).c,
      unassigned: one(`SELECT COUNT(*) AS c FROM tickets WHERE org_id = ? AND assignee_id IS NULL AND status IN ('open','pending')`).c,
      mine: db.prepare(`SELECT COUNT(*) AS c FROM tickets WHERE org_id = ? AND assignee_id = ? AND status IN ('open','pending')`).get(orgId, ctx.user.id).c,
      avgFirstResponseMinutes: frt === null ? null : Math.round(frt),
      csat: { average: csat.a === null ? null : Math.round(csat.a * 10) / 10, count: csat.n },
    };
  });

  router.get('/api/customers/:email/tickets', requireUser, (ctx) => {
    const email = ctx.params.email.toLowerCase();
    if (!email.includes('@')) throw badRequest('Invalid email');
    return queryTickets(ctx.db, ctx.user.orgId, { q: email, userId: ctx.user.id, sort: 'newest' });
  });
}

