import { tx } from '../db.js';
import { badRequest, forbidden, HttpError, notFound } from '../http.js';
import { requireRole, requireUser, randomToken, sha256 } from '../auth.js';
import { validate } from '../validate.js';
import { sendEmail, portalTicketUrl } from '../mailer.js';
import { config } from '../config.js';
import { PLANS, getPlan } from '../plans.js';
import { processDueReminders } from '../reminders.js';
import {
  PRIORITIES,
  STATUSES,
  addMessage,
  createTicket,
  getTicketByNumber,
  orgDto,
  ticketDto,
  updateTicket,
  usage,
} from '../tickets.js';
import { askCopilot } from '../ai-copilot.js';

const getOrg = (ctx) => ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.orgId);

function executeCreateTicket(ctx, rawParams) {
  const data = validate(rawParams, {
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
  const fresh = getTicketByNumber(ctx.db, ctx.user.orgId, t.number);
  return {
    ok: true,
    action: 'create_ticket',
    ticket: ticketDto(fresh),
    summary: `Created ticket #${t.number}: ${t.subject}.`,
  };
}

function executeUpdateTicket(ctx, rawParams) {
  const data = validate(rawParams, {
    ticketNumber: { type: 'int', min: 1, required: true, label: 'Ticket number' },
    status: { type: 'enum', values: STATUSES, label: 'Status' },
    priority: { type: 'enum', values: PRIORITIES, label: 'Priority' },
    assigneeId: { type: 'int', min: 1, label: 'Assignee ID' },
    assigneeName: { type: 'string', max: 120, label: 'Assignee name' },
    unassign: { type: 'bool' },
    category: { type: 'string', max: 60, label: 'Category' },
  });

  const t = getTicketByNumber(ctx.db, ctx.user.orgId, data.ticketNumber);
  const org = getOrg(ctx);
  const changes = {};
  if (data.status) changes.status = data.status;
  if (data.priority) changes.priority = data.priority;
  if (data.category !== undefined && data.category !== null) changes.category = data.category;

  if (data.unassign === true || rawParams?.assigneeId === null) {
    changes.assigneeId = null;
  } else if (data.assigneeId) {
    changes.assigneeId = data.assigneeId;
  } else if (data.assigneeName) {
    const member = ctx.db
      .prepare('SELECT id FROM users WHERE org_id = ? AND active = 1 AND (LOWER(name) = LOWER(?) OR LOWER(email) = LOWER(?))')
      .get(ctx.user.orgId, data.assigneeName, data.assigneeName);
    if (!member) throw badRequest(`No active team member found matching "${data.assigneeName}"`);
    changes.assigneeId = member.id;
  }

  if (!Object.keys(changes).length) {
    throw badRequest('Specify at least one ticket property to update');
  }

  const changed = updateTicket(ctx.db, t, changes, ctx.user.name);
  if (changed && changes.status === 'resolved' && t.status !== 'resolved') {
    sendEmail(ctx.db, {
      orgId: org.id,
      to: t.email,
      subject: `[${org.name}] Your request #${t.number} has been resolved`,
      body:
        `Hi ${t.name || 'there'},\n\nWe've marked your request "${t.subject}" as resolved.\n` +
        `If anything is still not right, just reply on the ticket page and we'll pick it back up.\n` +
        `We'd love to hear how we did — you can rate our help here:\n${portalTicketUrl(org.slug, t.public_token)}\n`,
    });
  }

  const updated = getTicketByNumber(ctx.db, ctx.user.orgId, t.number);
  return {
    ok: true,
    action: 'update_ticket',
    changed,
    ticket: ticketDto(updated),
    summary: changed ? `Updated ticket #${t.number}.` : `Ticket #${t.number} already matched those values.`,
  };
}

function executeAddInternalNote(ctx, rawParams) {
  const data = validate(rawParams, {
    ticketNumber: { type: 'int', min: 1, required: true, label: 'Ticket number' },
    body: { type: 'string', required: true, min: 1, max: 10000, label: 'Note' },
  });
  const t = getTicketByNumber(ctx.db, ctx.user.orgId, data.ticketNumber);
  addMessage(ctx.db, t, { authorType: 'agent', authorId: ctx.user.id, body: data.body, internal: true });
  return {
    ok: true,
    action: 'add_internal_note',
    summary: `Added internal note to ticket #${t.number}.`,
  };
}

function executeManageFollowUp(ctx, rawParams) {
  const data = validate(rawParams, {
    ticketNumber: { type: 'int', min: 1, required: true, label: 'Ticket number' },
    dueAt: { type: 'string', max: 64, label: 'Due date' },
    cancel: { type: 'bool' },
  });
  const t = getTicketByNumber(ctx.db, ctx.user.orgId, data.ticketNumber);
  if (data.cancel) {
    ctx.db.prepare('DELETE FROM follow_ups WHERE ticket_id = ? AND user_id = ?').run(t.id, ctx.user.id);
    return { ok: true, action: 'manage_follow_up', dueAt: null, summary: `Canceled follow-up reminder for ticket #${t.number}.` };
  }
  const date = typeof data.dueAt === 'string' ? new Date(data.dueAt) : new Date(NaN);
  if (!Number.isFinite(date.getTime())) throw badRequest('Choose a valid date and time.');
  const iso = date.toISOString();
  ctx.db.prepare(
    `INSERT INTO follow_ups (ticket_id, user_id, due_at, notified_at) VALUES (?, ?, ?, NULL)
     ON CONFLICT(ticket_id, user_id) DO UPDATE SET due_at = excluded.due_at, notified_at = NULL`,
  ).run(t.id, ctx.user.id, iso);
  return { ok: true, action: 'manage_follow_up', dueAt: iso, summary: `Set follow-up reminder on ticket #${t.number} for ${iso}.` };
}

function executeCreateReplyTemplate(ctx, rawParams) {
  const data = validate(rawParams, {
    name: { type: 'string', required: true, max: 80, label: 'Name' },
    body: { type: 'string', required: true, max: 10000, label: 'Message' },
  });
  const template = ctx.db
    .prepare('INSERT INTO reply_templates (org_id, name, body) VALUES (?, ?, ?) RETURNING id, name, body')
    .get(ctx.user.orgId, data.name, data.body);
  return {
    ok: true,
    action: 'create_reply_template',
    template: { ...template },
    summary: `Saved reply template "${template.name}".`,
  };
}

function executeAddMember(ctx, rawParams) {
  requireRole('admin')(ctx);
  const data = validate(rawParams, {
    memberId: { type: 'int', min: 1, label: 'Member ID' },
    email: { type: 'email' },
    role: { type: 'enum', values: ['admin', 'agent'], required: true, label: 'Role' },
  });

  const { db } = ctx;
  const org = getOrg(ctx);

  let existing = null;
  if (data.memberId) {
    existing = db.prepare('SELECT * FROM users WHERE id = ? AND org_id = ? AND active = 1').get(data.memberId, org.id);
    if (!existing) throw notFound('Team member not found');
  } else if (data.email) {
    existing = db.prepare('SELECT * FROM users WHERE email = ? AND org_id = ? AND active = 1').get(data.email, org.id);
  }

  if (existing) {
    if (existing.role === 'owner') throw forbidden("The owner's role can't be changed");
    db.prepare('UPDATE users SET role = ? WHERE id = ? AND org_id = ?').run(data.role, existing.id, org.id);
    return {
      ok: true,
      action: 'add_member',
      mode: 'updated',
      summary: `Updated ${existing.name} (${existing.email}) to ${data.role}.`,
      member: { id: existing.id, name: existing.name, email: existing.email, role: data.role },
    };
  }

  if (!data.email) throw badRequest('Email is required to invite a new team member');

  const u = usage(db, org);
  if (u.plan.agents !== null && u.agents + u.pendingInvites >= u.plan.agents) {
    throw new HttpError(402, `Your ${u.plan.name} plan includes ${u.plan.agents} agents. Upgrade to invite more teammates.`);
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) {
    throw new HttpError(409, 'That person already has a Deskora account');
  }

  const token = randomToken();
  tx(db, () => {
    db.prepare('DELETE FROM invites WHERE org_id = ? AND email = ?').run(org.id, data.email);
    db.prepare('INSERT INTO invites (org_id, email, role, token_hash, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(org.id, data.email, data.role, sha256(token), ctx.user.id, new Date(Date.now() + 7 * 864e5).toISOString());
  });
  const link = `${config.appUrl}/invite/${token}`;
  sendEmail(db, {
    orgId: org.id,
    to: data.email,
    subject: `${ctx.user.name} invited you to join ${org.name} on Deskora`,
    body: `You've been invited to help support ${org.name}'s customers as ${data.role === 'admin' ? 'an admin' : 'an agent'}.\n\nAccept your invitation (valid for 7 days):\n${link}\n`,
  });

  return {
    ok: true,
    action: 'add_member',
    mode: 'invited',
    inviteUrl: link,
    summary: `Invited ${data.email} as ${data.role}.`,
  };
}

function executeRemoveMember(ctx, rawParams) {
  requireRole('admin')(ctx);
  const data = validate(rawParams, {
    memberId: { type: 'int', min: 1, label: 'Member ID' },
    email: { type: 'email' },
    name: { type: 'string', max: 120, label: 'Member name' },
  });
  const { db } = ctx;
  let member = null;
  if (data.memberId) {
    member = db.prepare('SELECT * FROM users WHERE id = ? AND org_id = ? AND active = 1').get(data.memberId, ctx.user.orgId);
  } else if (data.email) {
    member = db.prepare('SELECT * FROM users WHERE email = ? AND org_id = ? AND active = 1').get(data.email, ctx.user.orgId);
  } else if (data.name) {
    member = db.prepare('SELECT * FROM users WHERE LOWER(name) = LOWER(?) AND org_id = ? AND active = 1').get(data.name, ctx.user.orgId);
  } else {
    throw badRequest('Specify a team member ID, email, or name to remove');
  }
  if (!member) throw notFound('Team member not found');
  if (member.role === 'owner') throw forbidden('The workspace owner cannot be removed');
  if (member.id === ctx.user.id) throw badRequest("You can't remove yourself");

  tx(db, () => {
    db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(member.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(member.id);
    db.prepare(`UPDATE tickets SET assignee_id = NULL WHERE assignee_id = ? AND status IN ('open','pending')`).run(member.id);
  });
  return {
    ok: true,
    action: 'remove_member',
    summary: `Removed ${member.name} (${member.email}) from the team.`,
  };
}

function executeRevokeInvite(ctx, rawParams) {
  requireRole('admin')(ctx);
  const data = validate(rawParams, {
    inviteId: { type: 'int', min: 1, label: 'Invite ID' },
    email: { type: 'email' },
  });
  let r;
  if (data.inviteId) {
    r = ctx.db.prepare('DELETE FROM invites WHERE id = ? AND org_id = ?').run(data.inviteId, ctx.user.orgId);
  } else if (data.email) {
    r = ctx.db.prepare('DELETE FROM invites WHERE email = ? AND org_id = ?').run(data.email, ctx.user.orgId);
  } else {
    throw badRequest('Specify an invite ID or email to revoke');
  }
  if (!r.changes) throw notFound('Invite not found');
  return {
    ok: true,
    action: 'revoke_invite',
    summary: `Revoked invitation${data.email ? ` for ${data.email}` : ''}.`,
  };
}

function executeUpdateSettings(ctx, rawParams) {
  requireRole('admin')(ctx);
  const data = validate(rawParams, {
    name: { type: 'string', max: 80, label: 'Company name' },
    brandColor: { type: 'color' },
    welcomeMessage: { type: 'string', max: 300, label: 'Welcome message' },
    categories: { type: 'any' },
  });

  const sets = [];
  const vals = [];
  if (data.name) { sets.push('name = ?'); vals.push(data.name); }
  if (data.brandColor) { sets.push('brand_color = ?'); vals.push(data.brandColor); }
  if (data.welcomeMessage) { sets.push('welcome_message = ?'); vals.push(data.welcomeMessage); }
  if (data.categories !== undefined && data.categories !== null) {
    if (!Array.isArray(data.categories)) throw badRequest('Categories must be a list');
    const cats = [...new Set(data.categories.map((c) => String(c).trim()).filter(Boolean))];
    if (cats.length > 20 || cats.some((c) => c.length > 60)) throw badRequest('Up to 20 categories, 60 characters each');
    sets.push('categories = ?');
    vals.push(JSON.stringify(cats));
  }

  if (!sets.length) throw badRequest('Specify at least one workspace setting to update');

  ctx.db.prepare(`UPDATE organizations SET ${sets.join(', ')} WHERE id = ?`).run(...vals, ctx.user.orgId);
  return {
    ok: true,
    action: 'update_settings',
    org: orgDto(getOrg(ctx), { full: true }),
    summary: 'Updated workspace settings.',
  };
}

function executeCreateApiKey(ctx, rawParams) {
  requireRole('admin')(ctx);
  const org = getOrg(ctx);
  if (!getPlan(org.plan).api) throw new HttpError(402, 'API access requires the Pro or Business plan');
  const { name } = validate(rawParams, { name: { type: 'string', required: true, max: 60, label: 'Key name' } });
  const secret = `dk_live_${randomToken(24)}`;
  ctx.db.prepare('INSERT INTO api_keys (org_id, name, prefix, key_hash, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(org.id, name, secret.slice(0, 12), sha256(secret), ctx.user.id);
  return {
    ok: true,
    action: 'create_api_key',
    apiKey: secret,
    summary: `Created API key "${name}". Copy it now — it won't be shown again.`,
  };
}

function executeRevokeApiKey(ctx, rawParams) {
  requireRole('admin')(ctx);
  const data = validate(rawParams, {
    keyId: { type: 'int', min: 1, label: 'Key ID' },
    name: { type: 'string', max: 60, label: 'Key name' },
  });
  let r;
  if (data.keyId) {
    r = ctx.db.prepare('DELETE FROM api_keys WHERE id = ? AND org_id = ?').run(data.keyId, ctx.user.orgId);
  } else if (data.name) {
    r = ctx.db.prepare('DELETE FROM api_keys WHERE LOWER(name) = LOWER(?) AND org_id = ?').run(data.name, ctx.user.orgId);
  } else {
    throw badRequest('Specify an API key ID or name to revoke');
  }
  if (!r.changes) throw notFound('API key not found');
  return {
    ok: true,
    action: 'revoke_api_key',
    summary: `Revoked API key${data.name ? ` "${data.name}"` : ''}.`,
  };
}

function executeChangePlan(ctx, rawParams) {
  requireRole('owner')(ctx);
  const { plan } = validate(rawParams, { plan: { type: 'enum', values: Object.keys(PLANS), required: true, label: 'Plan' } });
  const org = getOrg(ctx);
  const u = usage(ctx.db, org);
  const target = PLANS[plan];
  if (target.agents !== null && u.agents > target.agents) {
    throw badRequest(`The ${target.name} plan allows ${target.agents} agents — remove teammates before downgrading.`);
  }
  ctx.db.prepare('UPDATE organizations SET plan = ? WHERE id = ?').run(plan, org.id);
  if (!target.api) ctx.db.prepare('DELETE FROM api_keys WHERE org_id = ?').run(org.id);
  return {
    ok: true,
    action: 'change_plan',
    currentPlan: plan,
    summary: `Changed workspace plan to ${target.name}.`,
  };
}

function executeSendReminder(ctx, rawParams) {
  const data = validate(rawParams, {
    dueFollowUps: { type: 'bool' },
    allAgents: { type: 'bool' },
    ticketNumber: { type: 'int', min: 1, label: 'Ticket number' },
    recipientEmail: { type: 'email' },
    recipientName: { type: 'string', max: 120, label: 'Recipient name' },
    message: { type: 'string', max: 2000, label: 'Reminder message' },
  });

  if (data.dueFollowUps) {
    const { sent } = processDueReminders(ctx.db, { orgId: ctx.user.orgId });
    return {
      ok: true,
      action: 'send_reminder',
      sent,
      summary: sent
        ? `Sent ${sent} due follow-up reminder${sent === 1 ? '' : 's'} to team members.`
        : 'No due follow-up reminders waiting to be sent.',
    };
  }

  const org = getOrg(ctx);
  const ticket = data.ticketNumber ? getTicketByNumber(ctx.db, ctx.user.orgId, data.ticketNumber) : null;

  let recipients = [];
  if (data.allAgents) {
    requireRole('admin')(ctx);
    recipients = ctx.db
      .prepare('SELECT id, name, email FROM users WHERE org_id = ? AND active = 1 ORDER BY id')
      .all(ctx.user.orgId);
  } else if (data.recipientEmail || data.recipientName) {
    const lookup = data.recipientEmail || data.recipientName;
    const member = ctx.db
      .prepare('SELECT id, name, email FROM users WHERE org_id = ? AND active = 1 AND (LOWER(email) = LOWER(?) OR LOWER(name) = LOWER(?))')
      .get(ctx.user.orgId, lookup, lookup);
    if (!member) throw notFound(`No active team member found matching "${lookup}"`);
    recipients = [member];
  } else if (ticket?.assignee_id) {
    const assignee = ctx.db
      .prepare('SELECT id, name, email FROM users WHERE id = ? AND org_id = ? AND active = 1')
      .get(ticket.assignee_id, ctx.user.orgId);
    recipients = [assignee || ctx.user];
  } else {
    recipients = [ctx.user];
  }

  const subject = ticket
    ? `[${org.name}] Reminder: #${ticket.number} ${ticket.subject}`
    : `[${org.name}] Team reminder from ${ctx.user.name}`;
  const ticketLine = ticket
    ? `\n\nTicket #${ticket.number}: "${ticket.subject}" (${ticket.status}, ${ticket.priority} priority)\nOpen ticket: ${config.appUrl}/app/tickets/${ticket.number}\n`
    : '\n';
  const note = data.message || (ticket ? `Please review ticket #${ticket.number}.` : 'Please check the shared support queue.');

  for (const r of recipients) {
    sendEmail(ctx.db, {
      orgId: org.id,
      to: r.email,
      subject,
      body: `Hi ${r.name},\n\n${note}${ticketLine}`,
    });
  }

  return {
    ok: true,
    action: 'send_reminder',
    sent: recipients.length,
    summary: `Sent reminder to ${recipients.map((r) => r.name).join(', ')}.`,
  };
}

const ACTION_HANDLERS = {
  create_ticket: executeCreateTicket,
  update_ticket: executeUpdateTicket,
  add_internal_note: executeAddInternalNote,
  manage_follow_up: executeManageFollowUp,
  send_reminder: executeSendReminder,
  create_reply_template: executeCreateReplyTemplate,
  add_member: executeAddMember,
  remove_member: executeRemoveMember,
  revoke_invite: executeRevokeInvite,
  update_settings: executeUpdateSettings,
  create_api_key: executeCreateApiKey,
  revoke_api_key: executeRevokeApiKey,
  change_plan: executeChangePlan,
};

/** Register AI Copilot chat and human-in-the-loop execution routes. */
export function registerCopilotRoutes(router, { generate } = {}) {
  router.post('/api/ai/copilot/chat', requireUser, (ctx) => {
    const { message, history } = ctx.body ?? {};
    return askCopilot(ctx.db, ctx.user, { message, history }, { generate });
  });

  router.post('/api/ai/copilot/execute', requireUser, (ctx) => {
    const { action, params } = ctx.body ?? {};
    if (typeof action !== 'string' || !ACTION_HANDLERS[action]) {
      throw badRequest('Unsupported copilot action');
    }
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw badRequest('Invalid action parameters');
    }
    return ACTION_HANDLERS[action](ctx, params);
  });
}
