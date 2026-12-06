// Seeds a demo workspace: `npm run seed`
import { config } from './config.js';
import { openDb } from './db.js';
import { hashPassword, randomToken } from './auth.js';

const db = openDb(config.dbFile);
if (db.prepare("SELECT 1 FROM organizations WHERE slug = 'acme'").get()) {
  console.log('Demo workspace already exists → log in as owner@acme.test / password123');
  process.exit(0);
}

const org = db.prepare("INSERT INTO organizations (name, slug, plan, brand_color, welcome_message) VALUES (?, 'acme', 'pro', '#0f766e', ?)")
  .run('Acme Inc.', 'Hi! Tell us what is going on and our team will reply within a few hours.');
const orgId = org.lastInsertRowid;
const pw = hashPassword('password123');
const addUser = (name, email, role) =>
  db.prepare('INSERT INTO users (org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)').run(orgId, name, email, pw, role).lastInsertRowid;
const owner = addUser('Marianna Ebdah', 'owner@acme.test', 'owner');
const ranim = addUser('Ranim Alyasein', 'ranim@acme.test', 'admin');
const layan = addUser('Layan', 'layan@acme.test', 'agent');

const samples = [
  ['sara@example.com', 'Sara K.', "Can't log into my account", 'I reset my password twice but still get "invalid credentials".', 'Account', 'urgent', 'open', null, 0],
  ['omar@example.com', 'Omar H.', 'Charged twice for November', 'My card statement shows two charges of $29 on Nov 3rd.', 'Billing', 'high', 'open', ranim, 1],
  ['lina@example.com', 'Lina M.', 'Export to CSV is empty', 'When I export my reports the CSV file only has headers.', 'Technical issue', 'normal', 'pending', layan, 2],
  ['john@example.com', 'John D.', 'How do I add a teammate?', 'Where do I invite colleagues to my workspace?', 'General', 'low', 'resolved', owner, 4],
  ['nora@example.com', 'Nora A.', 'Dark mode request', 'Would love a dark theme for the dashboard!', 'General', 'low', 'closed', layan, 6],
  ['sara@example.com', 'Sara K.', 'Invoice address change', 'Please update the billing address on my invoices.', 'Billing', 'normal', 'open', null, 0.2],
];

let seq = 1000;
for (const [email, name, subject, description, category, priority, status, assignee, daysAgo] of samples) {
  seq += 1;
  const created = new Date(Date.now() - daysAgo * 864e5).toISOString();
  const resolved = ['resolved', 'closed'].includes(status) ? new Date(Date.now() - (daysAgo - 1) * 864e5).toISOString() : null;
  const firstResp = assignee ? new Date(Date.parse(created) + 47 * 60_000).toISOString() : null;
  const t = db.prepare(
    `INSERT INTO tickets (org_id, number, public_token, email, name, subject, description, category, priority, status, assignee_id,
       first_response_at, resolved_at, rating, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(orgId, seq, randomToken(24), email, name, subject, description, category, priority, status, assignee,
    firstResp, resolved, status === 'resolved' ? 5 : null, created, firstResp || created);
  if (assignee) {
    db.prepare("INSERT INTO messages (ticket_id, author_type, author_id, body, created_at) VALUES (?, 'agent', ?, ?, ?)")
      .run(t.lastInsertRowid, assignee, `Hi ${name.split(' ')[0]}, thanks for reaching out! I'm looking into this now.`, firstResp);
  }
}
db.prepare('UPDATE organizations SET ticket_seq = ? WHERE id = ?').run(seq, orgId);

console.log(`Seeded demo workspace "Acme Inc."
  Agent app:       ${config.appUrl}/login   (owner@acme.test / password123)
  Customer portal: ${config.appUrl}/portal/acme`);
