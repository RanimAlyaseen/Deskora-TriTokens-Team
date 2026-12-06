import { tx, now } from '../db.js';
import { badRequest, HttpError, notFound } from '../http.js';
import { createSession, destroySession, hashPassword, verifyPassword, sha256, requireUser } from '../auth.js';
import { validate, slugify } from '../validate.js';
import { orgDto } from '../tickets.js';
import { getPlan } from '../plans.js';

const RESERVED_SLUGS = new Set(['app', 'api', 'admin', 'portal', 'login', 'signup', 'www', 'support', 'help']);

function uniqueSlug(db, base) {
  let slug = RESERVED_SLUGS.has(base) ? `${base}-team` : base;
  let i = 2;
  while (db.prepare('SELECT 1 FROM organizations WHERE slug = ?').get(slug)) slug = `${base}-${i++}`;
  return slug;
}

export function meDto(db, user) {
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(user.orgId);
  return { user, org: { ...orgDto(org, { full: true }), planDetails: getPlan(org.plan) } };
}

export function registerAuthRoutes(router, { limiters }) {
  router.post('/api/auth/signup', (ctx) => {
    limiters.auth(ctx.ip);
    const data = validate(ctx.body, {
      orgName: { type: 'string', required: true, max: 80, label: 'Company name' },
      name: { type: 'string', required: true, max: 80, label: 'Your name' },
      email: { type: 'email', required: true },
      password: { type: 'password', required: true, min: 8, max: 200, label: 'Password' },
    });
    const { db } = ctx;
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) {
      throw new HttpError(409, 'An account with this email already exists. Try logging in.');
    }
    const userId = tx(db, () => {
      const slug = uniqueSlug(db, slugify(data.orgName));
      const org = db.prepare('INSERT INTO organizations (name, slug) VALUES (?, ?)').run(data.orgName, slug);
      const user = db
        .prepare('INSERT INTO users (org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
        .run(org.lastInsertRowid, data.name, data.email, hashPassword(data.password), 'owner');
      return Number(user.lastInsertRowid);
    });
    createSession(db, ctx.res, userId);
    const user = db.prepare('SELECT id, org_id AS orgId, name, email, role FROM users WHERE id = ?').get(userId);
    return [201, meDto(db, { ...user })];
  });

  router.post('/api/auth/login', (ctx) => {
    limiters.auth(ctx.ip);
    const data = validate(ctx.body, {
      email: { type: 'email', required: true },
      password: { type: 'password', required: true, max: 200 },
    });
    const row = ctx.db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(data.email);
    if (!row || !verifyPassword(data.password, row.password_hash)) {
      throw new HttpError(401, 'Incorrect email or password');
    }
    createSession(ctx.db, ctx.res, row.id);
    return meDto(ctx.db, { id: row.id, orgId: row.org_id, name: row.name, email: row.email, role: row.role });
  });

  router.post('/api/auth/logout', (ctx) => {
    destroySession(ctx.db, ctx.req, ctx.res);
    return { ok: true };
  });

  router.get('/api/auth/me', requireUser, (ctx) => meDto(ctx.db, ctx.user));

  router.patch('/api/auth/me', requireUser, (ctx) => {
    const data = validate(ctx.body, {
      name: { type: 'string', max: 80, label: 'Name' },
      currentPassword: { type: 'password', max: 200 },
      newPassword: { type: 'password', min: 8, max: 200, label: 'New password' },
    });
    const { db, user } = ctx;
    if (data.name) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(data.name, user.id);
    if (data.newPassword) {
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
      if (!data.currentPassword || !verifyPassword(data.currentPassword, row.password_hash)) {
        throw badRequest('Current password is incorrect');
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(data.newPassword), user.id);
    }
    const fresh = db.prepare('SELECT id, org_id AS orgId, name, email, role FROM users WHERE id = ?').get(user.id);
    return meDto(db, { ...fresh });
  });

  // ---- Team invitations -----------------------------------------------------

  router.get('/api/invites/:token', (ctx) => {
    const inv = ctx.db
      .prepare(
        `SELECT i.email, i.role, i.expires_at, o.name AS org_name FROM invites i JOIN organizations o ON o.id = i.org_id
          WHERE i.token_hash = ?`,
      )
      .get(sha256(ctx.params.token));
    if (!inv || inv.expires_at < now()) throw notFound('This invitation is invalid or has expired');
    return { email: inv.email, role: inv.role, orgName: inv.org_name };
  });

  router.post('/api/invites/:token/accept', (ctx) => {
    limiters.auth(ctx.ip);
    const data = validate(ctx.body, {
      name: { type: 'string', required: true, max: 80, label: 'Your name' },
      password: { type: 'password', required: true, min: 8, max: 200, label: 'Password' },
    });
    const { db } = ctx;
    const inv = db.prepare('SELECT * FROM invites WHERE token_hash = ?').get(sha256(ctx.params.token));
    if (!inv || inv.expires_at < now()) throw notFound('This invitation is invalid or has expired');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(inv.email)) {
      throw new HttpError(409, 'An account with this email already exists');
    }
    const userId = tx(db, () => {
      const r = db
        .prepare('INSERT INTO users (org_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)')
        .run(inv.org_id, data.name, inv.email, hashPassword(data.password), inv.role);
      db.prepare('DELETE FROM invites WHERE id = ?').run(inv.id);
      return Number(r.lastInsertRowid);
    });
    createSession(db, ctx.res, userId);
    const user = db.prepare('SELECT id, org_id AS orgId, name, email, role FROM users WHERE id = ?').get(userId);
    return [201, meDto(db, { ...user })];
  });
}
