// Run locally with node --experimental-sqlite src/seed-feature-lab.js
import { config } from './config.js';
import { openDb, tx } from './db.js';
import { hashPassword, randomToken } from './auth.js';

const exportReply = 'Open Billing, choose the invoice month, then select Download PDF.';
// Conversation offsets are hours after submission. Each sample is a fictional support case.
const cases = [
  { name: 'Mira', subject: 'Need the June invoice PDF', details: 'Finance needs a PDF for our audit. Where do I download it?', hoursAgo: 120, status: 'closed', rating: 5,
    messages: [[1, 'agent', exportReply], [2, 'customer', 'Found it. Thank you!']] },
  { name: 'Theo', subject: 'Can I download an older invoice?', details: 'I see the current charge but need the receipt for the previous month.', hoursAgo: 74, status: 'resolved', rating: 4,
    messages: [[3, 'agent', exportReply], [4, 'customer', 'That worked for last month too.']] },
  { name: 'Jana', subject: 'Where is the invoice download?', details: 'My accountant asked for a PDF rather than a screenshot.', hoursAgo: 5, status: 'open' },
  { name: 'Sami', subject: 'Checkout times out on order confirmation', details: 'The payment screen has timed out three times. Our shop cannot take orders.', category: 'Technical issue', priority: 'urgent', hoursAgo: 30, status: 'open',
    messages: [[24, 'customer', 'We are still blocked. Is anyone looking at this?']] },
  { name: 'Rita', subject: 'Locked out before payroll', details: 'My recovery link expired and payroll closes today.', category: 'Account', priority: 'high', hoursAgo: 17, status: 'open' },
  { name: 'Nico', subject: 'New operator cannot sign in', details: 'Our evening operator sees an expired invitation.', category: 'Account', priority: 'high', hoursAgo: 2, status: 'pending',
    messages: [[0.25, 'agent', 'I sent a fresh invitation. Can you confirm it opens?']] },
  { name: 'Dina', subject: 'Stock sync freezes at 80%', details: 'The warehouse import stalls on the final screen. I can capture the screen if that helps.', category: 'Technical issue', hoursAgo: 48, status: 'pending',
    messages: [[1, 'agent', 'What error do you see next to the progress bar?'], [2, 'customer', 'There are three warnings. Can I attach a screenshot?']] },
  { name: 'Alex', subject: 'Receipt layout shifts when printed', details: 'In print preview the total covers the last item. The PDF shows the overlap.', category: 'Technical issue', priority: 'low', hoursAgo: 36, status: 'open',
    messages: [[2, 'agent', 'Which fields overlap on page two?'], [4, 'customer', 'Can I send the sample PDF here so you can see it?']] },
  { name: 'Noor', subject: 'Update company display name', details: 'Where can I change the company name customers see?', category: 'General', priority: 'low', hoursAgo: 96, status: 'resolved', rating: 5,
    messages: [[0.5, 'agent', 'Open workspace settings, edit the company name and save.'], [1, 'customer', 'Done, the new name is visible.']] },
];

const db = openDb(config.dbFile);
try {
  tx(db, () => {
    if (db.prepare('SELECT id FROM organizations WHERE slug = ?').get('feature-lab')) {
      console.log('Feature Lab already exists. Your tickets were preserved.');
      return;
    }
    const password = randomToken(12);
    const org = db.prepare('INSERT INTO organizations (slug, name, plan, ticket_seq) VALUES (?, ?, ?, ?)')
      .run('feature-lab', 'Feature Lab', 'pro', 1000 + cases.length).lastInsertRowid;
    const agent = db.prepare('INSERT INTO users (org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
      .run(org, 'Demo Agent', 'owner@feature-lab.test', hashPassword(password), 'owner').lastInsertRowid;
    const insertTicket = db.prepare(`INSERT INTO tickets (org_id, number, public_token, name, email, subject, description,
      category, priority, status, assignee_id, first_response_at, resolved_at, rating, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertMessage = db.prepare('INSERT INTO messages (ticket_id, author_type, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)');
    const now = Date.now();
    for (const [index, sample] of cases.entries()) {
      const at = hours => new Date(now + (hours - sample.hoursAgo) * 3600000).toISOString();
      const messages = sample.messages ?? [];
      const firstReply = messages.find(([, type]) => type === 'agent');
      const lastHour = messages.at(-1)?.[0] ?? 0;
      const resolved = ['closed', 'resolved'].includes(sample.status) ? at(lastHour + 0.25) : null;
      const ticket = insertTicket.run(org, 1001 + index, randomToken(24), sample.name, sample.name.toLowerCase() + '@example.test',
        sample.subject, sample.details, sample.category ?? 'Billing', sample.priority ?? 'normal', sample.status,
        firstReply ? agent : null, firstReply ? at(firstReply[0]) : null, resolved, sample.rating ?? null, at(0), resolved ?? at(lastHour)).lastInsertRowid;
      for (const [hour, type, body] of messages) {
        insertMessage.run(ticket, type, type === 'agent' ? agent : null, body, at(hour));
      }
    }
    console.log('Feature Lab demo login: owner@feature-lab.test / ' + password);
  });
} finally {
  db.close();
}
