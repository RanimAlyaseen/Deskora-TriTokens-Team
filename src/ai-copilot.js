import { now } from './db.js';
import { HttpError } from './http.js';
import { PLANS } from './plans.js';
import { PRIORITIES, STATUSES, orgDto, usage } from './tickets.js';
import { validate } from './validate.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';
const UNAVAILABLE = 'AI Copilot is currently unavailable. Please try again later.';

export const COPILOT_INTENTS = ['execute_action', 'chat_reply'];
export const COPILOT_ACTIONS = [
  'create_ticket',
  'update_ticket',
  'add_internal_note',
  'manage_follow_up',
  'send_reminder',
  'add_member',
  'remove_member',
  'revoke_invite',
  'update_settings',
  'create_reply_template',
  'create_api_key',
  'revoke_api_key',
  'change_plan',
  'none',
];

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: COPILOT_INTENTS },
    action: { type: 'string', enum: COPILOT_ACTIONS },
    params: {
      type: 'object',
      properties: {
        // Tickets & notes & follow-ups
        ticketNumber: { type: 'integer' },
        status: { type: 'string', enum: STATUSES },
        priority: { type: 'string', enum: PRIORITIES },
        assigneeId: { type: 'integer' },
        assigneeName: { type: 'string' },
        unassign: { type: 'boolean' },
        category: { type: 'string' },
        subject: { type: 'string' },
        description: { type: 'string' },
        body: { type: 'string' },
        dueAt: { type: 'string' },
        cancel: { type: 'boolean' },
        dueFollowUps: { type: 'boolean' },
        allAgents: { type: 'boolean' },
        recipientName: { type: 'string' },
        recipientEmail: { type: 'string' },
        message: { type: 'string' },
        // Team & invites
        email: { type: 'string' },
        role: { type: 'string', enum: ['admin', 'agent'] },
        name: { type: 'string' },
        memberId: { type: 'integer' },
        inviteId: { type: 'integer' },
        // Settings & billing
        brandColor: { type: 'string' },
        welcomeMessage: { type: 'string' },
        categories: { type: 'array', items: { type: 'string' } },
        plan: { type: 'string', enum: Object.keys(PLANS) },
        // API keys
        keyId: { type: 'integer' },
      },
    },
    confirmationSummary: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['intent', 'action', 'params', 'confirmationSummary', 'message'],
};

/** Build a read-only, tenant-scoped workspace snapshot for the AI copilot. */
export function buildCopilotContext(db, user) {
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(user.orgId);
  const stats = usage(db, org);
  const isAdmin = user.role === 'admin' || user.role === 'owner';

  const members = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role,
              (SELECT COUNT(*) FROM tickets t WHERE t.assignee_id = u.id AND t.status IN ('open','pending')) AS openTickets
         FROM users u
        WHERE u.org_id = ? AND u.active = 1
        ORDER BY u.created_at`,
    )
    .all(user.orgId)
    .map((m) => ({ ...m }));

  const pendingInvites = db
    .prepare('SELECT id, email, role, expires_at AS expiresAt FROM invites WHERE org_id = ? AND expires_at > ? ORDER BY created_at DESC')
    .all(user.orgId, now())
    .map((i) => ({ ...i }));

  const byStatus = { open: 0, pending: 0, resolved: 0, closed: 0 };
  for (const r of db.prepare('SELECT status, COUNT(*) AS c FROM tickets WHERE org_id = ? GROUP BY status').all(user.orgId)) {
    byStatus[r.status] = r.c;
  }

  const byPriority = { low: 0, normal: 0, high: 0, urgent: 0 };
  for (const r of db.prepare(`SELECT priority, COUNT(*) AS c FROM tickets WHERE org_id = ? AND status IN ('open','pending') GROUP BY priority`).all(user.orgId)) {
    byPriority[r.priority] = r.c;
  }

  const recentTickets = db
    .prepare(
      `SELECT t.number, t.subject, t.status, t.priority, t.category, t.email AS customerEmail,
              t.name AS customerName, u.name AS assigneeName, t.created_at AS createdAt, t.updated_at AS updatedAt
         FROM tickets t
         LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.org_id = ?
        ORDER BY t.updated_at DESC
        LIMIT 30`,
    )
    .all(user.orgId)
    .map((t) => ({ ...t }));

  const replyTemplates = db
    .prepare('SELECT id, name FROM reply_templates WHERE org_id = ? ORDER BY name COLLATE NOCASE')
    .all(user.orgId)
    .map((t) => ({ ...t }));

  const followUps = db
    .prepare(
      `SELECT t.number AS ticketNumber, t.subject, f.due_at AS dueAt
         FROM follow_ups f
         JOIN tickets t ON t.id = f.ticket_id
        WHERE f.user_id = ? AND t.org_id = ?
        ORDER BY f.due_at`,
    )
    .all(user.id, user.orgId)
    .map((f) => ({ ...f }));

  const apiKeys = isAdmin
    ? db
        .prepare('SELECT id, name, prefix, last_used_at AS lastUsedAt FROM api_keys WHERE org_id = ? ORDER BY created_at DESC')
        .all(user.orgId)
        .map((k) => ({ ...k }))
    : [];

  const recentEmails = isAdmin
    ? db
        .prepare('SELECT id, to_email AS "to", subject, created_at AS createdAt FROM outbox WHERE org_id = ? ORDER BY id DESC LIMIT 10')
        .all(user.orgId)
        .map((e) => ({ ...e }))
    : [];

  return {
    currentUser: { id: user.id, name: user.name, email: user.email, role: user.role },
    workspace: orgDto(org, { full: true }),
    availablePlans: Object.values(PLANS).map((p) => ({ id: p.id, name: p.name, price: p.price, agents: p.agents, ticketsPerMonth: p.ticketsPerMonth, api: p.api })),
    planUsage: {
      plan: stats.plan.name,
      agentLimit: stats.plan.agents,
      activeAgents: stats.agents,
      pendingInvites: stats.pendingInvites,
      ticketsThisMonth: stats.ticketsThisMonth,
      monthlyTicketLimit: stats.plan.ticketsPerMonth,
    },
    teamMembers: members,
    pendingInvites,
    ticketCounts: { byStatus, activeByPriority: byPriority },
    recentTickets,
    replyTemplates,
    myFollowUps: followUps,
    apiKeys,
    recentEmails,
  };
}

function buildSystemInstruction(context) {
  return [
    'You are the Deskora Admin & Agent Copilot for a single tenant workspace.',
    'Respond strictly in valid JSON matching the required schema.',
    'Capabilities:',
    '1. Answer questions about tickets, stats, team members, invites, follow-ups, reply templates, API keys, billing/plans, outbox emails, or workspace settings using ONLY the provided workspace context. Use intent="chat_reply", action="none", params={}, confirmationSummary="".',
    '2. Propose workspace actions using intent="execute_action" and one of:',
    '   - action="create_ticket": Create a ticket on behalf of a customer (params: { email, name?, subject, description, category?, priority? }).',
    '   - action="update_ticket": Update a ticket (params: { ticketNumber, status?, priority?, assigneeId?, assigneeName?, unassign?, category? }). Valid status: open, pending, resolved, closed. Valid priority: low, normal, high, urgent.',
    '   - action="add_internal_note": Add an internal team-only note to a ticket (params: { ticketNumber, body }). Never visible to customers.',
    '   - action="manage_follow_up": Set or cancel a personal follow-up reminder on a ticket (params: { ticketNumber, dueAt? (ISO-8601 UTC timestamp), cancel?: boolean }).',
    '   - action="send_reminder": Send an automated internal email reminder to workspace staff (never to customers) for due follow-ups or specific tickets/teammates (params: { dueFollowUps?: boolean, ticketNumber?: number, recipientName?: string, recipientEmail?: string, allAgents?: boolean, message?: string }).',
    '   - action="create_reply_template": Save a reusable reply template for the team (params: { name, body }).',
    '   - action="add_member": Invite a new teammate (params: { email, role: "admin" | "agent" }) OR update an existing active member\'s role (params: { memberId or email, role: "admin" | "agent" }). Admin/owner only.',
    '   - action="remove_member": Remove/deactivate a team member (params: { memberId?, email?, name? }). Admin/owner only.',
    '   - action="revoke_invite": Cancel a pending invitation (params: { inviteId?, email? }). Admin/owner only.',
    '   - action="update_settings": Update workspace settings (params: { name?, brandColor? (hex #rrggbb), welcomeMessage?, categories? (string[]) }). Admin/owner only.',
    '   - action="create_api_key": Create a workspace REST API key (params: { name }). Admin/owner only on Pro/Business plans.',
    '   - action="revoke_api_key": Revoke/delete an API key (params: { keyId?, name? }). Admin/owner only.',
    '   - action="change_plan": Change workspace subscription plan (params: { plan: "free" | "pro" | "business" }). Owner only.',
    'Rules:',
    '- NEVER invent ticket numbers, member IDs, API keys, or statistics not present in the context.',
    '- NEVER send replies or emails to external customers.',
    '- When intent="execute_action", provide a clear, concise confirmationSummary describing the exact change and a helpful message explaining what will happen when the user confirms.',
    '- If the user asks for an unsupported action or missing required details (like which ticket number, email, or plan), use intent="chat_reply", action="none" and ask for clarification.',
    '- Reply in the same language as the user\'s message when appropriate.',
    '',
    `CURRENT_TIME_UTC: ${now()}`,
    `WORKSPACE_CONTEXT:\n${JSON.stringify(context)}`,
  ].join('\n');
}

function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-10)
    .filter((m) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
    .map((m) => ({ role: m.role, parts: [{ text: m.text.trim().slice(0, 2000) }] }));
}

function validateCopilotPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(502, 'AI Copilot returned an invalid response format.');
  }
  const parsed = validate(raw, {
    intent: { type: 'enum', values: COPILOT_INTENTS, required: true, label: 'Intent' },
    action: { type: 'enum', values: COPILOT_ACTIONS, required: true, label: 'Action' },
    confirmationSummary: { type: 'string', max: 500 },
    message: { type: 'string', required: true, max: 4000, label: 'Message' },
  });
  const params = raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? raw.params : {};
  if (parsed.intent === 'execute_action' && parsed.action === 'none') {
    throw new HttpError(400, 'AI Copilot returned an incomplete action proposal. Please rephrase your request.');
  }
  return {
    intent: parsed.intent,
    action: parsed.action,
    params,
    confirmationSummary: parsed.confirmationSummary || '',
    message: parsed.message,
  };
}

async function callGemini({ systemInstruction, contents }) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new HttpError(503, UNAVAILABLE);

  const signal = AbortSignal.timeout(20_000);
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      redirect: 'error',
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: RESPONSE_SCHEMA,
        },
      }),
    });
    if (!response.ok) throw new HttpError(503, UNAVAILABLE);
    const result = await response.json();
    const candidate = result.candidates?.[0];
    if (candidate?.finishReason !== 'STOP') throw new HttpError(503, UNAVAILABLE);
    const text = candidate.content.parts.filter((part) => !part.thought).map((part) => part.text).join('');
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (signal.aborted) throw new HttpError(504, 'AI Copilot took too long to respond. Please try again.');
    throw new HttpError(503, UNAVAILABLE);
  }
}

/** Query the AI Copilot with tenant-scoped context; never mutates the database. */
export async function askCopilot(db, user, { message, history = [] }, { generate } = {}) {
  const clean = validate({ message }, {
    message: { type: 'string', required: true, min: 1, max: 2000, label: 'Message' },
  });
  const context = buildCopilotContext(db, user);
  const systemInstruction = buildSystemInstruction(context);
  const contents = [...normalizeHistory(history), { role: 'user', parts: [{ text: clean.message }] }];

  const raw = generate ? await generate({ systemInstruction, contents, schema: RESPONSE_SCHEMA }) : await callGemini({ systemInstruction, contents });
  return validateCopilotPayload(raw);
}
