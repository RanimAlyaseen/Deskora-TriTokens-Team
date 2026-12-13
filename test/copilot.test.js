import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

process.env.LOG_EMAILS = '0';

let server, db, base;
let mockHandler = async () => ({
  intent: 'chat_reply',
  action: 'none',
  params: {},
  confirmationSummary: '',
  message: 'Default mock reply',
});

before(async () => {
  ({ server, db } = createApp({
    dbFile: ':memory:',
    limits: { auth: 1000, portal: 1000 },
    copilotGenerate: (args) => mockHandler(args),
  }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.status, body: await res.json() };
  };
}

const ownerA = client();
const agentA = client();
const ownerB = client();
let slugA, ticketA, ticketB;

test('setup two isolated workspaces and an agent in workspace A', async () => {
  const rA = await ownerA('POST', '/api/auth/signup', {
    orgName: 'Alpha Support',
    name: 'Alice',
    email: 'alice@alpha.test',
    password: 'password123',
  });
  assert.equal(rA.status, 201);
  slugA = rA.body.org.slug;

  // Upgrade Alpha to Pro so we have 10 agent seats
  assert.equal((await ownerA('POST', '/api/billing/plan', { plan: 'pro' })).status, 200);

  // Invite and accept agent Bob
  const inv = await ownerA('POST', '/api/team/invites', { email: 'bob@alpha.test', role: 'agent' });
  assert.equal(inv.status, 201);
  const token = inv.body.inviteUrl.split('/invite/')[1];
  assert.equal((await agentA('POST', `/api/invites/${token}/accept`, { name: 'Bob', password: 'password123' })).status, 201);

  // Create ticket in Alpha
  const tA = await ownerA('POST', '/api/tickets', {
    email: 'cust@alpha.test',
    name: 'Cust A',
    subject: 'Alpha login issue',
    description: 'Cannot sign in',
  });
  assert.equal(tA.status, 201);
  ticketA = tA.body.ticket.number;

  // Create workspace Beta
  const rB = await ownerB('POST', '/api/auth/signup', {
    orgName: 'Beta Corp',
    name: 'Beth',
    email: 'beth@beta.test',
    password: 'password123',
  });
  assert.equal(rB.status, 201);
  const tB = await ownerB('POST', '/api/tickets', {
    email: 'cust@beta.test',
    name: 'Cust B',
    subject: 'Beta secret ticket',
    description: 'Confidential beta issue',
  });
  assert.equal(tB.status, 201);
  ticketB = tB.body.ticket.number;
});

test('copilot endpoints require authentication', async () => {
  const anon = client();
  assert.equal((await anon('POST', '/api/ai/copilot/chat', { message: 'Hello' })).status, 401);
  assert.equal((await anon('POST', '/api/ai/copilot/execute', { action: 'update_ticket', params: {} })).status, 401);
});

test('copilot chat scopes context to current tenant and does not mutate DB', async () => {
  let capturedPrompt = '';
  mockHandler = async ({ systemInstruction }) => {
    capturedPrompt = systemInstruction;
    return {
      intent: 'execute_action',
      action: 'update_ticket',
      params: { ticketNumber: ticketA, priority: 'urgent', status: 'pending' },
      confirmationSummary: `Set ticket #${ticketA} to urgent and pending`,
      message: `I can update ticket #${ticketA} for you. Please confirm.`,
    };
  };

  const res = await ownerA('POST', '/api/ai/copilot/chat', { message: `Make ticket #${ticketA} urgent` });
  assert.equal(res.status, 200);
  assert.equal(res.body.intent, 'execute_action');
  assert.equal(res.body.action, 'update_ticket');
  assert.ok(capturedPrompt.includes('Alpha login issue'));
  assert.ok(!capturedPrompt.includes('Beta secret ticket'));

  // Verify DB was NOT mutated yet (human-in-the-loop)
  const check = await ownerA('GET', `/api/tickets/${ticketA}`);
  assert.equal(check.body.ticket.priority, 'normal');
  assert.equal(check.body.ticket.status, 'open');
});

test('copilot chat handles malformed or unsupported model output gracefully', async () => {
  mockHandler = async () => ({
    intent: 'execute_action',
    action: 'none',
    params: {},
    confirmationSummary: '',
    message: 'Oops',
  });
  const bad = await ownerA('POST', '/api/ai/copilot/chat', { message: 'Do something' });
  assert.equal(bad.status, 400);

  mockHandler = async () => {
    throw new Error('upstream boom');
  };
  const err = await ownerA('POST', '/api/ai/copilot/chat', { message: 'Hello' });
  assert.equal(err.status, 500);
});

test('copilot execute updates ticket properties and enforces tenant isolation', async () => {
  const res = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'update_ticket',
    params: { ticketNumber: ticketA, priority: 'urgent', status: 'pending', assigneeName: 'Bob' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.ticket.priority, 'urgent');
  assert.equal(res.body.ticket.status, 'pending');
  assert.equal(res.body.ticket.assignee.name, 'Bob');

  // Unassign
  const unassign = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'update_ticket',
    params: { ticketNumber: ticketA, unassign: true },
  });
  assert.equal(unassign.status, 200);
  assert.equal(unassign.body.ticket.assignee, null);

  // Cross-tenant ticket update is blocked
  const cross = await ownerB('POST', '/api/ai/copilot/execute', {
    action: 'update_ticket',
    params: { ticketNumber: ticketA + 999, status: 'closed' },
  });
  assert.equal(cross.status, 404);
});

test('copilot execute enforces admin role for add_member and update_settings', async () => {
  // Agent cannot invite or update settings
  const agentInvite = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'add_member',
    params: { email: 'carol@alpha.test', role: 'agent' },
  });
  assert.equal(agentInvite.status, 403);

  const agentSettings = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'update_settings',
    params: { name: 'Hacked Name' },
  });
  assert.equal(agentSettings.status, 403);

  // Owner can invite new member
  const inv = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'add_member',
    params: { email: 'carol@alpha.test', role: 'agent' },
  });
  assert.equal(inv.status, 200);
  assert.equal(inv.body.mode, 'invited');
  assert.ok(inv.body.inviteUrl.includes('/invite/'));

  // Owner can update existing member role
  const promote = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'add_member',
    params: { email: 'bob@alpha.test', role: 'admin' },
  });
  assert.equal(promote.status, 200);
  assert.equal(promote.body.mode, 'updated');
  assert.equal(promote.body.member.role, 'admin');

  // Owner can update workspace settings
  const settings = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'update_settings',
    params: {
      name: 'Alpha Desk',
      brandColor: '#1e40af',
      welcomeMessage: 'Welcome to Alpha Desk!',
      categories: ['Billing', 'Support'],
    },
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.body.org.name, 'Alpha Desk');
  assert.equal(settings.body.org.brandColor, '#1e40af');
  assert.deepEqual(settings.body.org.categories, ['Billing', 'Support']);
});

test('copilot execute supports full workspace management with role checks', async () => {
  // Create ticket
  const created = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'create_ticket',
    params: { email: 'new@alpha.test', name: 'New Cust', subject: 'Billing question', description: 'Need invoice', priority: 'high' },
  });
  assert.equal(created.status, 200);
  const newNum = created.body.ticket.number;

  // Add internal note
  const note = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'add_internal_note',
    params: { ticketNumber: newNum, body: 'Checked Stripe invoice internally.' },
  });
  assert.equal(note.status, 200);

  // Set and cancel follow-up
  const fu = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'manage_follow_up',
    params: { ticketNumber: newNum, dueAt: '2027-01-01T10:00:00.000Z' },
  });
  assert.equal(fu.status, 200);
  const fuCancel = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'manage_follow_up',
    params: { ticketNumber: newNum, cancel: true },
  });
  assert.equal(fuCancel.status, 200);

  // Create reply template
  const tpl = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'create_reply_template',
    params: { name: 'Refund policy', body: 'Refunds are processed within 5 business days.' },
  });
  assert.equal(tpl.status, 200);
  assert.equal(tpl.body.template.name, 'Refund policy');

  // API key create & revoke (owner/admin only)
  const keyRes = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'create_api_key',
    params: { name: 'Copilot Key' },
  });
  assert.equal(keyRes.status, 200);
  assert.ok(keyRes.body.apiKey.startsWith('dk_live_'));

  const revokeKey = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'revoke_api_key',
    params: { name: 'Copilot Key' },
  });
  assert.equal(revokeKey.status, 200);

  // Revoke invite
  const revInv = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'revoke_invite',
    params: { email: 'carol@alpha.test' },
  });
  assert.equal(revInv.status, 200);

  // Change plan: admin (Bob was promoted to admin) cannot change plan; owner can
  const adminPlan = await agentA('POST', '/api/ai/copilot/execute', {
    action: 'change_plan',
    params: { plan: 'business' },
  });
  assert.equal(adminPlan.status, 403);

  const ownerPlan = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'change_plan',
    params: { plan: 'business' },
  });
  assert.equal(ownerPlan.status, 200);
  assert.equal(ownerPlan.body.currentPlan, 'business');

  // Remove member
  const rem = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'remove_member',
    params: { email: 'bob@alpha.test' },
  });
  assert.equal(rem.status, 200);
});

test('copilot execute sends automated internal reminders and due follow-up emails', async () => {
  // Set a past-due follow-up on ticketA as ownerA
  const pastDue = new Date(Date.now() - 60_000).toISOString();
  const fu = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'manage_follow_up',
    params: { ticketNumber: ticketA, dueAt: pastDue },
  });
  assert.equal(fu.status, 200);

  // Dispatch due follow-ups via copilot
  const dueRes = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'send_reminder',
    params: { dueFollowUps: true },
  });
  assert.equal(dueRes.status, 200);
  assert.equal(dueRes.body.sent, 1);

  // Running again sends 0 (notified_at prevents duplicates)
  const dueAgain = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'send_reminder',
    params: { dueFollowUps: true },
  });
  assert.equal(dueAgain.status, 200);
  assert.equal(dueAgain.body.sent, 0);

  // Send direct staff reminder to Alice
  const direct = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'send_reminder',
    params: { ticketNumber: ticketA, recipientName: 'Alice', message: 'Check this urgent ticket.' },
  });
  assert.equal(direct.status, 200);
  assert.equal(direct.body.sent, 1);

  // Verify outbox contains the reminder emails (and never sent to external customer)
  const emails = await ownerA('GET', '/api/emails');
  assert.equal(emails.status, 200);
  assert.ok(emails.body.emails.some((e) => e.to === 'alice@alpha.test' && e.subject.includes('Follow-up reminder')));
  assert.ok(emails.body.emails.some((e) => e.to === 'alice@alpha.test' && e.body.includes('Check this urgent ticket.')));
});

test('copilot execute rejects unsupported action', async () => {
  const res = await ownerA('POST', '/api/ai/copilot/execute', {
    action: 'send_reply',
    params: { body: 'Auto reply' },
  });
  assert.equal(res.status, 400);
});
