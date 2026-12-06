import { tx, now } from './db.js';
import { HttpError, notFound } from './http.js';
import { randomToken } from './auth.js';
import { sendEmail, portalTicketUrl } from './mailer.js';
import { getPlan } from './plans.js';

export const STATUSES = ['open', 'pending', 'resolved', 'closed'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const PRIORITY_ORDER = `CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

export function orgDto(org, { full = false } = {}) {
  const base = {
    name: org.name,
    slug: org.slug,
    brandColor: org.brand_color,
    welcomeMessage: org.welcome_message,
    categories: JSON.parse(org.categories || '[]'),
  };
  if (!full) return base;
  return { ...base, id: org.id, plan: org.plan, createdAt: org.created_at };
}

export function ticketDto(t, { includeToken = false, includeCustomerMeta = true } = {}) {
  const dto = {
    number: t.number,
    subject: t.subject,
    description: t.description,
    category: t.category,
    status: t.status,
    priority: t.priority,
    source: t.source,
    rating: t.rating,
    ratingComment: t.rating_comment,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    firstResponseAt: t.first_response_at,
    resolvedAt: t.resolved_at,
  };
  if (includeCustomerMeta) {
    dto.email = t.email;
    dto.name = t.name;
    dto.assignee = t.assignee_id ? { id: t.assignee_id, name: t.assignee_name } : null;
    dto.messageCount = t.message_count ?? undefined;
  }
  if (includeToken) dto.token = t.public_token;
  return dto;
}

export function messageDto(m) {
  return {
    id: m.id,
    authorType: m.author_type,
    authorName: m.author_type === 'agent' ? m.author_name || 'Support' : m.author_type === 'system' ? 'System' : null,
    body: m.body,
    internal: !!m.internal,
    createdAt: m.created_at,
  };
}

export function getOrgBySlug(db, slug) {
  const org = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(slug);
  if (!org) throw notFound('Support portal not found');
  return org;
}

function monthlyTicketCount(db, orgId) {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE org_id = ? AND created_at >= ?').get(orgId, start.toISOString()).c;
}

export function usage(db, org) {
  const plan = getPlan(org.plan);
  const agents = db.prepare('SELECT COUNT(*) AS c FROM users WHERE org_id = ? AND active = 1').get(org.id).c;
  const pendingInvites = db.prepare('SELECT COUNT(*) AS c FROM invites WHERE org_id = ? AND expires_at > ?').get(org.id, now()).c;
  return {
    plan,
    agents,
    pendingInvites,
    ticketsThisMonth: monthlyTicketCount(db, org.id),
  };
}

/** Create a ticket for an organization (portal, agent-created, or API). */
export function createTicket(db, org, input) {
  const plan = getPlan(org.plan);
  if (plan.ticketsPerMonth !== null && monthlyTicketCount(db, org.id) >= plan.ticketsPerMonth) {
    throw new HttpError(429, `${org.name} has reached its monthly ticket limit. Please contact them directly.`);
  }
  const categories = JSON.parse(org.categories || '[]');
  const category = input.category && categories.includes(input.category) ? input.category : null;

  return tx(db, () => {
    const { ticket_seq: number } = db
      .prepare('UPDATE organizations SET ticket_seq = ticket_seq + 1 WHERE id = ? RETURNING ticket_seq')
      .get(org.id);
    const token = randomToken(24);
    const ts = now();
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO tickets (org_id, number, public_token, email, name, subject, description, category, priority, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(org.id, number, token, input.email, input.name || null, input.subject, input.description, category,
        input.priority || 'normal', input.source || 'portal', ts, ts);
    const acknowledgment = 'We received your request and will get back to you soon.';
    db.prepare("INSERT INTO messages (ticket_id, author_type, body, internal, created_at) VALUES (?, 'system', ?, 0, ?)")
      .run(lastInsertRowid, acknowledgment, ts);
    sendEmail(db, {
      orgId: org.id,
      to: input.email,
      subject: `[${org.name}] We received your request #${number}: ${input.subject}`,
      body: `Hi ${input.name || 'there'},\n\n${acknowledgment}\n\nYour ticket number is #${number}.\n` +
        `View or reply to your ticket: ${portalTicketUrl(org.slug, token)}\n`,
    });
    return db.prepare('SELECT * FROM tickets WHERE id = ?').get(lastInsertRowid);
  });
}

const TICKET_SELECT = `
  SELECT t.*, u.name AS assignee_name,
         (SELECT COUNT(*) FROM messages m WHERE m.ticket_id = t.id AND m.internal = 0) AS message_count
    FROM tickets t LEFT JOIN users u ON u.id = t.assignee_id`;

export function getTicketByNumber(db, orgId, number) {
  const t = db.prepare(`${TICKET_SELECT} WHERE t.org_id = ? AND t.number = ?`).get(orgId, Number(number));
  if (!t) throw notFound('Ticket not found');
  return t;
}

export function getTicketByToken(db, orgId, token) {
  const t = db.prepare(`${TICKET_SELECT} WHERE t.org_id = ? AND t.public_token = ?`).get(orgId, token);
  if (!t) throw notFound('Ticket not found');
  return t;
}

export function listMessages(db, ticketId, { includeInternal }) {
  return db
    .prepare(
      `SELECT m.*, u.name AS author_name FROM messages m LEFT JOIN users u ON u.id = m.author_id
        WHERE m.ticket_id = ? ${includeInternal ? '' : 'AND m.internal = 0'} ORDER BY m.id`,
    )
    .all(ticketId)
    .map(messageDto);
}

export function addMessage(db, ticket, { authorType, authorId = null, body, internal = false }) {
  const ts = now();
  db.prepare('INSERT INTO messages (ticket_id, author_type, author_id, body, internal, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(ticket.id, authorType, authorId, body, internal ? 1 : 0, ts);
  db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(ts, ticket.id);
  if (authorType === 'agent' && !internal && !ticket.first_response_at) {
    db.prepare('UPDATE tickets SET first_response_at = ? WHERE id = ?').run(ts, ticket.id);
  }
}

/** Apply status/priority/assignee changes, logging a system note for each. Returns true if anything changed. */
export function updateTicket(db, ticket, changes, actor) {
  const sets = [];
  const vals = [];
  const notes = [];
  if (changes.status && changes.status !== ticket.status) {
    sets.push('status = ?');
    vals.push(changes.status);
    if (changes.status === 'resolved' || changes.status === 'closed') {
      sets.push('resolved_at = ?');
      vals.push(now());
    } else {
      sets.push('resolved_at = NULL');
    }
    notes.push(`${actor} changed status from ${ticket.status} to ${changes.status}`);
  }
  if (changes.priority && changes.priority !== ticket.priority) {
    sets.push('priority = ?');
    vals.push(changes.priority);
    notes.push(`${actor} changed priority from ${ticket.priority} to ${changes.priority}`);
  }
  if (changes.assigneeId !== undefined && (changes.assigneeId ?? null) !== (ticket.assignee_id ?? null)) {
    let label = 'nobody';
    if (changes.assigneeId !== null) {
      const agent = db.prepare('SELECT name FROM users WHERE id = ? AND org_id = ? AND active = 1').get(changes.assigneeId, ticket.org_id);
      if (!agent) throw new HttpError(400, 'Assignee must be an active member of your team');
      label = agent.name;
    }
    sets.push('assignee_id = ?');
    vals.push(changes.assigneeId);
    notes.push(`${actor} assigned the ticket to ${label}`);
  }
  if (changes.category !== undefined && changes.category !== ticket.category) {
    sets.push('category = ?');
    vals.push(changes.category);
    notes.push(`${actor} set category to ${changes.category || 'none'}`);
  }
  if (!sets.length) return false;
  sets.push('updated_at = ?');
  vals.push(now());
  db.prepare(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ?`).run(...vals, ticket.id);
  for (const body of notes) {
    db.prepare('INSERT INTO messages (ticket_id, author_type, body, internal) VALUES (?, ?, ?, 1)').run(ticket.id, 'system', body);
  }
  return true;
}

/** Filterable, paginated ticket queue for an organization. */
export function queryTickets(db, orgId, { status, priority, assignee, q, sort, page = 1, pageSize = 25, userId, category }) {
  const where = ['t.org_id = ?'];
  const vals = [orgId];
  if (status === 'active') where.push(`t.status IN ('open','pending')`);
  else if (status && STATUSES.includes(status)) { where.push('t.status = ?'); vals.push(status); }
  if (priority && PRIORITIES.includes(priority)) { where.push('t.priority = ?'); vals.push(priority); }
  if (category) { where.push('t.category = ?'); vals.push(category); }
  if (assignee === 'me') { where.push('t.assignee_id = ?'); vals.push(userId); }
  else if (assignee === 'unassigned') where.push('t.assignee_id IS NULL');
  else if (assignee && /^\d+$/.test(assignee)) { where.push('t.assignee_id = ?'); vals.push(Number(assignee)); }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    const num = Number(String(q).replace(/^#/, ''));
    where.push(`(t.subject LIKE ? ESCAPE '\\' OR t.email LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\' OR t.number = ?)`);
    vals.push(like, like, like, Number.isInteger(num) ? num : -1);
  }
  const order = {
    newest: 't.created_at DESC',
    oldest: 't.created_at ASC',
    updated: 't.updated_at DESC',
    priority: `${PRIORITY_ORDER}, t.created_at ASC`,
  }[sort] || 't.updated_at DESC';

  const whereSql = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS c FROM tickets t WHERE ${whereSql}`).get(...vals).c;
  const size = Math.min(Math.max(Number(pageSize) || 25, 1), 100);
  const p = Math.max(Number(page) || 1, 1);
  const rows = db.prepare(`${TICKET_SELECT} WHERE ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...vals, size, (p - 1) * size);

  const counts = { open: 0, pending: 0, resolved: 0, closed: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) AS c FROM tickets WHERE org_id = ? GROUP BY status').all(orgId)) {
    counts[r.status] = r.c;
  }
  return { tickets: rows.map((r) => ticketDto(r)), total, page: p, pageSize: size, counts };
}
