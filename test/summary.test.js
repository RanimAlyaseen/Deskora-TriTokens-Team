import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTicket } from '../src/ai-summary.js';

test('AI summary sends ticket context server-side and returns only structured suggestions', async (t) => {
  const oldKey = process.env.GEMINI_API_KEY;
  t.after(() => { if (oldKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldKey; });
  process.env.GEMINI_API_KEY = 'test-only';
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert.equal(options.headers['x-goog-api-key'], 'test-only');
    request = JSON.parse(options.body);
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      summary: 'The customer cannot access the account.', nextStep: 'Check the login error and ask for more details.',
    }) }] } }] });
  });
  const result = await summarizeTicket('Login help', 'I cannot sign in', [{ role: 'customer', body: 'Still blocked' }]);
  assert.equal(result.summary, 'The customer cannot access the account.');
  assert.equal(result.nextStep, 'Check the login error and ask for more details.');
  assert.deepEqual(JSON.parse(request.contents[0].parts[0].text).messages, [{ role: 'customer', body: 'Still blocked' }]);
  assert.equal(request.generationConfig.responseMimeType, 'application/json');
});

test('AI summary fails safely when the key or provider is unavailable', async (t) => {
  const oldKey = process.env.GEMINI_API_KEY;
  t.after(() => { if (oldKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = oldKey; });
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(summarizeTicket('A', 'B', []), { status: 503 });
  process.env.GEMINI_API_KEY = 'test-only';
  t.mock.method(globalThis, 'fetch', async () => new Response('rate limited', { status: 429 }));
  await assert.rejects(summarizeTicket('A', 'B', []), { status: 503 });
});

