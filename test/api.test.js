import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

process.env.LOG_EMAILS = '0';

let server, db, base;

before(async () => {
  ({ server, db } = createApp({ dbFile: ':memory:', limits: { auth: 1000, portal: 1000 } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

/** Tiny client that keeps a cookie jar per "browser". */
function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.status, body: await res.json() };
  };
}

const owner = client();
const customer = client();
let slug, ticketToken, ticketNumber;

test('company signs up and gets a portal slug', async () => {
  const r = await owner('POST', '/api/auth/signup', { orgName: 'Globex Corp', name: 'Hank', email: 'hank@globex.test', password: 'supersecret' });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, 'owner');
  slug = r.body.org.slug;
  assert.equal(slug, 'globex-corp');

  const dup = await client()('POST', '/api/auth/signup', { orgName: 'X', name: 'Y', email: 'HANK@globex.test', password: 'supersecret' });
  assert.equal(dup.status, 409);
});

test('login rejects wrong password and accepts correct one', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/auth/login', { email: 'hank@globex.test', password: 'nope-nope' })).status, 401);
  const ok = await c('POST', '/api/auth/login', { email: 'hank@globex.test', password: 'supersecret' });
  assert.equal(ok.status, 200);
  assert.equal((await c('GET', '/api/auth/me')).body.user.email, 'hank@globex.test');
});

test('customer submits a ticket with email, subject and description', async () => {
  const portal = await customer('GET', `/api/portal/${slug}`);
  assert.equal(portal.body.name, 'Globex Corp');

  const bad = await customer('POST', `/api/portal/${slug}/tickets`, { email: 'not-an-email', subject: 'Hi', description: 'short' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.details.email);

  const r = await customer('POST', `/api/portal/${slug}/tickets`, {
    email: 'Jane@Customer.io', name: 'Jane', subject: 'Cannot reset password', description: 'The reset link in the email gives a 404 page.', category: 'Account',
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.ticket.number, 1001);
  assert.equal(r.body.ticket.status, 'open');
  assert.ok(r.body.ticket.token.length > 20);
  ticketToken = r.body.ticket.token;
  ticketNumber = r.body.ticket.number;

  const view = await customer('GET', `/api/portal/${slug}/tickets/${ticketToken}`);
  assert.equal(view.body.ticket.subject, 'Cannot reset password');
  assert.equal(view.body.ticket.email, 'jane@customer.io');
  assert.equal(view.body.ticket.status, 'open');
  assert.equal(view.body.ticket.firstResponseAt, null);
  assert.equal(view.body.messages.length, 1);
  const [ack] = view.body.messages;
  assert.equal(ack.authorType, 'system');
  assert.equal(ack.body, 'We received your request and will get back to you soon.');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM outbox WHERE to_email = ?').get('jane@customer.io').count, 1);

  const email = db.prepare('SELECT * FROM outbox WHERE to_email = ?').get('jane@customer.io');
  assert.match(email.subject, /#1001/);
  assert.ok(email.body.includes(ack.body));
});

test('honeypot field rejects bots', async () => {
  const r = await customer('POST', `/api/portal/${slug}/tickets`, { email: 'bot@spam.io', subject: 'Buy now', description: 'Cheap stuff here!!', website: 'http://spam' });
  assert.equal(r.status, 400);
});

test('AI Draft uses only customer context and leaves sending to the agent', async (t) => {
  const realFetch = globalThis.fetch;
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  process.env.GEMINI_API_KEY = 'test-only';
  const prompts = [];
  let providerResponse = Response.json({ candidates: [{ finishReason: 'STOP', content: {
    parts: [{ text: JSON.stringify({ reply: 'Could you try opening a fresh reset link?' }) }],
  } }] });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(base + '/')) return realFetch(url, options);
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'test-only');
    options.signal.throwIfAborted();
    const request = JSON.parse(options.body);
    assert.equal(request.generationConfig.responseMimeType, 'application/json');
    prompts.push(JSON.parse(request.contents[0].parts[0].text));
    return providerResponse.clone();
  });
  const path = `/api/tickets/${ticketNumber}/ai-draft`;
  const other = client();
  const signup = await other('POST', '/api/auth/signup', { orgName: 'Other workspace', name: 'Sam', email: 'sam@other.test', password: 'test-password' });
  assert.equal((await other('POST', path, {})).status, 404);
  assert.equal((await customer('POST', path, {})).status, 401);
  assert.equal(prompts.length, 0);
  const before = await owner('GET', `/api/tickets/${ticketNumber}`);
  const outboxSize = () => db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;
  const mailBefore = outboxSize();
  const result = await owner('POST', path, {});
  assert.deepEqual(result, { status: 200, body: { reply: 'Could you try opening a fresh reset link?' } });
  assert.deepEqual(prompts[0], { subject: before.body.ticket.subject, message: before.body.ticket.description });
  assert.deepEqual(await owner('GET', `/api/tickets/${ticketNumber}`), before);
  assert.equal(outboxSize(), mailBefore);

  // Both workspaces have the same ticket number but different customer messages.
  const portal = `/api/portal/${signup.body.org.slug}/tickets`;
  const extra = await customer('POST', portal, {
    email: 'draft@example.test', subject: 'Delivery question', description: 'When should my order arrive?',
  });
  const ticket = extra.body.ticket;
  assert.equal(ticket.number, ticketNumber);
  await customer('POST', `${portal}/${ticket.token}/messages`, { body: 'It arrived damaged.' });
  await other('POST', `/api/tickets/${ticket.number}/messages`, { body: 'Team-only detail', internal: true });
  assert.equal((await other('POST', path, {})).status, 200);
  assert.deepEqual(prompts.at(-1), { subject: ticket.subject, message: 'It arrived damaged.' });
  providerResponse = Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'invalid' }] } }] });
  assert.equal((await owner('POST', path, {})).status, 503);
  providerResponse = new Response('provider details', { status: 429 });
  const failed = await owner('POST', path, {});
  assert.equal(failed.status, 503);
  assert.match(failed.body.error, /write your reply/);
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  assert.equal((await owner('POST', path, {})).status, 504);
  const calls = prompts.length;
  process.env.GEMINI_API_KEY = '';
  assert.equal((await owner('POST', path, {})).status, 503);
  assert.equal(prompts.length, calls);
});

test('AI Sentiment classifies customer sentiment, excludes internal notes, and handles errors gracefully', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  process.env.GEMINI_API_KEY = 'test-only';
  const realFetch = globalThis.fetch;
  const prompts = [];
  let providerResponse = Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: JSON.stringify({ sentiment: 'Angry', reason: 'The customer is frustrated that the reset link fails.' }) }] },
    }],
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(base + '/')) return realFetch(url, options);
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'test-only');
    options.signal.throwIfAborted();
    const request = JSON.parse(options.body);
    assert.equal(request.generationConfig.responseMimeType, 'application/json');
    assert.deepEqual(request.generationConfig.responseJsonSchema.properties.sentiment.enum, ['Angry', 'Neutral', 'Happy']);
    prompts.push(JSON.parse(request.contents[0].parts[0].text));
    return providerResponse.clone();
  });

  const path = `/api/tickets/${ticketNumber}/ai-sentiment`;
  assert.equal((await customer('POST', path, {})).status, 401);
  assert.equal((await owner('POST', '/api/tickets/999999/ai-sentiment', {})).status, 404);
  assert.equal(prompts.length, 0);

  const before = await owner('GET', `/api/tickets/${ticketNumber}`);
  const outboxBefore = db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;
  const result = await owner('POST', path, {});
  assert.deepEqual(result, {
    status: 200,
    body: { sentiment: 'Angry', reason: 'The customer is frustrated that the reset link fails.' },
  });
  assert.deepEqual(prompts[0], { subject: before.body.ticket.subject, message: before.body.ticket.description });
  assert.deepEqual(await owner('GET', `/api/tickets/${ticketNumber}`), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, outboxBefore);

  providerResponse = Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: JSON.stringify({ sentiment: 'Furious', reason: 'Invalid enum value.' }) }] },
    }],
  });
  assert.equal((await owner('POST', path, {})).status, 503);

  providerResponse = Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'invalid' }] } }] });
  assert.equal((await owner('POST', path, {})).status, 503);

  providerResponse = new Response('provider details', { status: 429 });
  assert.equal((await owner('POST', path, {})).status, 503);

  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  assert.equal((await owner('POST', path, {})).status, 504);

  const calls = prompts.length;
  process.env.GEMINI_API_KEY = '';
  assert.equal((await owner('POST', path, {})).status, 503);
  assert.equal(prompts.length, calls);
});

test('AI Translate translates tickets and replies in structured JSON without auto-sending', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  process.env.GEMINI_API_KEY = 'test-only';
  const realFetch = globalThis.fetch;
  const prompts = [];
  let providerResponse = Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: JSON.stringify({ detectedLanguage: 'Spanish', translatedText: 'My order has not arrived yet.' }) }] },
    }],
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(base + '/')) return realFetch(url, options);
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'test-only');
    options.signal.throwIfAborted();
    const request = JSON.parse(options.body);
    assert.equal(request.generationConfig.responseMimeType, 'application/json');
    prompts.push(JSON.parse(request.contents[0].parts[0].text));
    return providerResponse.clone();
  });

  const path = `/api/tickets/${ticketNumber}/ai-translate`;
  const other = client();
  const signup = await other('POST', '/api/auth/signup', { orgName: 'Translate other', name: 'Leo', email: 'leo@translate.test', password: 'test-password' });
  assert.equal((await other('POST', path, {})).status, 404);
  assert.equal((await customer('POST', path, {})).status, 401);
  assert.equal(prompts.length, 0);

  const before = await owner('GET', `/api/tickets/${ticketNumber}`);
  const outboxBefore = db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n;
  const toEnglish = await owner('POST', path, { direction: 'to-english' });
  assert.deepEqual(toEnglish, {
    status: 200,
    body: { detectedLanguage: 'Spanish', translatedText: 'My order has not arrived yet.' },
  });
  assert.deepEqual(prompts[0], { subject: before.body.ticket.subject, message: before.body.ticket.description });
  assert.deepEqual(await owner('GET', `/api/tickets/${ticketNumber}`), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, outboxBefore);

  assert.equal((await owner('POST', path, { direction: 'to-customer', text: '', targetLanguage: 'Spanish' })).status, 400);
  assert.equal((await owner('POST', path, { direction: 'to-customer', text: 'Hello', targetLanguage: '' })).status, 400);

  providerResponse = Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: JSON.stringify({ detectedLanguage: 'Spanish', translatedText: 'Estamos revisando tu pedido ahora.' }) }] },
    }],
  });
  const toCustomer = await owner('POST', path, {
    direction: 'to-customer',
    text: 'We are checking your order now.',
    targetLanguage: 'Spanish',
  });
  assert.deepEqual(toCustomer, {
    status: 200,
    body: { detectedLanguage: 'Spanish', translatedText: 'Estamos revisando tu pedido ahora.' },
  });
  assert.deepEqual(prompts[1], { text: 'We are checking your order now.', targetLanguage: 'Spanish' });
  assert.deepEqual(await owner('GET', `/api/tickets/${ticketNumber}`), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, outboxBefore);

  // Exclude internal notes when translating incoming customer messages.
  const portal = `/api/portal/${signup.body.org.slug}/tickets`;
  const extra = await customer('POST', portal, {
    email: 'es@example.test', subject: 'Ayuda', description: 'No puedo entrar.',
  });
  await other('POST', `/api/tickets/${extra.body.ticket.number}/messages`, { body: 'Internal team note', internal: true });
  assert.equal((await other('POST', `/api/tickets/${extra.body.ticket.number}/ai-translate`, {})).status, 200);
  assert.deepEqual(prompts.at(-1), { subject: 'Ayuda', message: 'No puedo entrar.' });

  providerResponse = Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not-json' }] } }] });
  assert.equal((await owner('POST', path, {})).status, 503);

  providerResponse = new Response('rate limited', { status: 429 });
  assert.equal((await owner('POST', path, {})).status, 503);

  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  assert.equal((await owner('POST', path, {})).status, 504);

  const calls = prompts.length;
  process.env.GEMINI_API_KEY = '';
  assert.equal((await owner('POST', path, {})).status, 503);
  assert.equal(prompts.length, calls);
});

test('unauthenticated users cannot read the agent queue', async () => {
  assert.equal((await customer('GET', '/api/tickets')).status, 401);
});

test('agent sees the ticket, filters, replies, and customer sees public reply only', async () => {
  const q = await owner('GET', '/api/tickets?status=open&priority=normal');
  assert.equal(q.body.total, 1);
  assert.equal(q.body.counts.open, 1);
  assert.equal((await owner('GET', '/api/tickets?priority=urgent')).body.total, 0);
  assert.equal((await owner('GET', '/api/tickets?q=jane')).body.total, 1);
  assert.equal((await owner('GET', `/api/tickets?q=%23${ticketNumber}`)).body.total, 1);

  await owner('POST', `/api/tickets/${ticketNumber}/messages`, { body: 'Customer is on legacy SSO', internal: true });
  const reply = await owner('POST', `/api/tickets/${ticketNumber}/messages`, { body: 'We fixed the link, please try again!', status: 'pending' });
  assert.equal(reply.status, 201);
  assert.equal(reply.body.ticket.status, 'pending');
  assert.equal(reply.body.ticket.assignee.name, 'Hank'); // auto-assigned on first reply
  assert.ok(reply.body.ticket.firstResponseAt);

  const view = await customer('GET', `/api/portal/${slug}/tickets/${ticketToken}`);
  assert.equal(view.body.messages.length, 2);
  assert.equal(view.body.messages[1].body, 'We fixed the link, please try again!');
  assert.ok(!JSON.stringify(view.body).includes('legacy SSO'));
});

test('customer reply re-opens ticket; rating only after resolution', async () => {
  const early = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/rating`, { rating: 5 });
  assert.equal(early.status, 400);

  await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/messages`, { body: 'Still broken :(' });
  let t = await owner('GET', `/api/tickets/${ticketNumber}`);
  assert.equal(t.body.ticket.status, 'open');

  t = await owner('PATCH', `/api/tickets/${ticketNumber}`, { status: 'resolved', priority: 'high' });
  assert.equal(t.body.ticket.status, 'resolved');
  assert.equal(t.body.ticket.priority, 'high');
  assert.ok(t.body.messages.some((m) => m.authorType === 'system' && m.body.includes('priority')));

  const rate = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/rating`, { rating: 4, comment: 'Thanks!' });
  assert.equal(rate.status, 200);
  const stats = await owner('GET', '/api/stats');
  assert.equal(stats.body.csat.average, 4);
  assert.equal(stats.body.byStatus.resolved, 1);
});

test('tenants are isolated from each other', async () => {
  const other = client();
  await other('POST', '/api/auth/signup', { orgName: 'Initech', name: 'Bill', email: 'bill@initech.test', password: 'supersecret' });
  assert.equal((await other('GET', `/api/tickets/${ticketNumber}`)).status, 404);
  assert.equal((await other('GET', '/api/tickets')).body.total, 0);
  assert.equal((await customer('GET', `/api/portal/initech/tickets/${ticketToken}`)).status, 404);
});

test('team invites respect plan limits and roles', async () => {
  const inv = await owner('POST', '/api/team/invites', { email: 'agent@globex.test', role: 'agent' });
  assert.equal(inv.status, 201);
  const token = inv.body.inviteUrl.split('/invite/')[1];

  // Free plan allows 2 seats: owner + 1 pending invite → full.
  const over = await owner('POST', '/api/team/invites', { email: 'third@globex.test', role: 'agent' });
  assert.equal(over.status, 402);

  const agent = client();
  const acc = await agent('POST', `/api/invites/${token}/accept`, { name: 'Alice', password: 'agentpass1' });
  assert.equal(acc.status, 201);
  assert.equal(acc.body.user.role, 'agent');
  assert.equal((await agent('GET', '/api/tickets')).body.total, 1);
  assert.equal((await agent('PATCH', '/api/org', { name: 'Hacked' })).status, 403);
  assert.equal((await agent('POST', '/api/billing/plan', { plan: 'business' })).status, 403);
});

test('saved replies can be created by agents and shared only within their workspace', async () => {
  const path = '/api/reply-templates';
  const agent = client();
  await agent('POST', '/api/auth/login', { email: 'agent@globex.test', password: 'agentpass1' });
  const input = { name: 'Invoice', body: 'افتح قسم الفواتير.\nFatura seçin.' };
  assert.equal((await customer('POST', path, input)).status, 401);
  assert.equal((await customer('GET', path)).status, 401);
  assert.equal((await agent('POST', path, { ...input, body: ' ' })).status, 400);
  const saved = await agent('POST', path, input);
  assert.equal(saved.status, 201);
  assert.equal(saved.body.template.body, input.body);
  assert.deepEqual((await owner('GET', path)).body.templates, [saved.body.template]);
  const other = client();
  await other('POST', '/api/auth/login', { email: 'bill@initech.test', password: 'supersecret' });
  assert.deepEqual((await other('GET', path)).body.templates, []);
});

test('follow-ups are private, reschedulable and independent of ticket status', async () => {
  const agent = client();
  await agent('POST', '/api/auth/login', { email: 'agent@globex.test', password: 'agentpass1' });
  const other = client();
  await other('POST', '/api/auth/login', { email: 'bill@initech.test', password: 'supersecret' });
  const detail = `/api/tickets/${ticketNumber}`;
  const path = detail + '/follow-up';
  const list = '/api/follow-ups/due';
  const future = new Date(Date.now() + 86400000).toISOString();
  const past = new Date(Date.now() - 60000).toISOString();
  const before = (await owner('GET', detail)).body;
  assert.equal((await customer('GET', list)).status, 401);
  assert.equal((await other('POST', path, { dueAt: past })).status, 404);
  assert.equal((await agent('POST', path, { dueAt: 'invalid' })).status, 400);
  assert.equal((await agent('POST', path, { dueAt: future })).body.dueAt, future);
  assert.deepEqual((await agent('GET', list)).body.reminders, []);
  assert.equal((await agent('POST', path, { dueAt: past })).body.dueAt, past);
  assert.equal((await agent('GET', list)).body.reminders[0].number, ticketNumber);
  assert.equal((await owner('GET', detail)).body.followUpAt, null);
  assert.deepEqual((await owner('GET', list)).body.reminders, []);
  await owner('DELETE', path);
  assert.equal((await agent('GET', detail)).body.followUpAt, past);
  const portal = await customer('GET', `/api/portal/${slug}/tickets/${ticketToken}`);
  assert.equal(portal.body.followUpAt, undefined);
  await agent('DELETE', path);
  assert.deepEqual((await agent('GET', list)).body.reminders, []);
  const after = (await agent('GET', detail)).body;
  assert.equal(after.ticket.status, before.ticket.status);
  assert.deepEqual(after.messages, before.messages);
});

test('API keys require a paid plan and authenticate the REST API', async () => {
  assert.equal((await owner('POST', '/api/api-keys', { name: 'Zapier' })).status, 402);
  assert.equal((await owner('POST', '/api/billing/plan', { plan: 'pro' })).body.currentPlan, 'pro');
  const k = await owner('POST', '/api/api-keys', { name: 'Zapier' });
  assert.equal(k.status, 201);
  const api = client();
  const auth = { authorization: `Bearer ${k.body.key}` };
  assert.equal((await api('GET', '/api/v1/tickets')).status, 401);
  const created = await api('POST', '/api/v1/tickets', { email: 'bot@integr.io', subject: 'From API', description: 'Created via REST', priority: 'urgent' }, auth);
  assert.equal(created.status, 201);
  assert.equal(created.body.data.source, 'api');
  const list = await api('GET', '/api/v1/tickets?priority=urgent', null, auth);
  assert.equal(list.body.total, 1);
});

test('rejects non-JSON bodies (CSRF defence)', async () => {
  const res = await fetch(`${base}/api/portal/${slug}/tickets`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a@b.co&subject=hey&description=helloworld',
  });
  assert.equal(res.status, 415);
});

test('serves the SPA shell for app routes and blocks path traversal', async () => {
  const res = await fetch(`${base}/portal/${slug}`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<div id="app">/);
  assert.ok(res.headers.get('content-security-policy'));
  const trav = await fetch(`${base}/..%2f..%2fpackage.json`);
  assert.notEqual(trav.status, 200);
});

test('customer can reopen a resolved ticket, but not open or closed tickets', async () => {
  // Currently resolved from earlier test; reopen via dedicated endpoint without reason.
  const reopened = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/reopen`, {});
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.ticket.status, 'open');
  assert.equal(reopened.body.ticket.resolvedAt, null);

  const t = await owner('GET', `/api/tickets/${ticketNumber}`);
  assert.equal(t.body.ticket.status, 'open');
  assert.ok(t.body.messages.some((m) => m.authorType === 'system' && m.body.includes('reopened resolved ticket')));

  // Cannot reopen an already open ticket.
  const alreadyOpen = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/reopen`, {});
  assert.equal(alreadyOpen.status, 400);

  // Resolve again, then reopen with a reason.
  await owner('PATCH', `/api/tickets/${ticketNumber}`, { status: 'resolved' });
  const reopenedWithReason = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/reopen`, {
    reason: 'The issue came back after refreshing',
  });
  assert.equal(reopenedWithReason.status, 200);
  assert.equal(reopenedWithReason.body.ticket.status, 'open');
  assert.ok(reopenedWithReason.body.messages.some((m) => m.body === 'The issue came back after refreshing'));

  // Resolve again, then reopen by sending a normal reply.
  await owner('PATCH', `/api/tickets/${ticketNumber}`, { status: 'resolved' });
  const replyReopen = await customer('POST', `/api/portal/${slug}/tickets/${ticketToken}/messages`, {
    body: 'Following up on this resolved ticket',
  });
  assert.equal(replyReopen.status, 201);
  assert.equal(replyReopen.body.ticket.status, 'open');
  assert.equal(replyReopen.body.ticket.resolvedAt, null);

  // Closed tickets cannot be reopened.
  const extra = await customer('POST', `/api/portal/${slug}/tickets`, {
    email: 'sam@customer.io', subject: 'Closed check', description: 'Testing closed reopen rejection.',
  });
  await owner('PATCH', `/api/tickets/${extra.body.ticket.number}`, { status: 'closed' });
  const closedReopen = await customer('POST', `/api/portal/${slug}/tickets/${extra.body.ticket.token}/reopen`, {});
  assert.equal(closedReopen.status, 400);
});
