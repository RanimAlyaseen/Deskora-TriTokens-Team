import crypto from 'node:crypto';
import { config } from './config.js';
import { forbidden, parseCookies, setCookie, unauthorized, HttpError } from './http.js';
import { getPlan } from './plans.js';

export const SESSION_COOKIE = 'dk_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function createSession(db, res, userId) {
  const token = randomToken();
  const expires = new Date(Date.now() + config.sessionDays * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, expires);
  setCookie(res, SESSION_COOKIE, token, { maxAge: config.sessionDays * 86400, secure: config.secureCookies });
}

export function destroySession(db, req, res) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  setCookie(res, SESSION_COOKIE, '', { maxAge: 0, secure: config.secureCookies });
}

/** Resolve the logged-in user (with their org) from the session cookie, or null. */
export function loadSessionUser(db, req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.org_id, u.name, u.email, u.role, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND u.active = 1`,
    )
    .get(sha256(token));
  if (!row) return null;
  if (row.expires_at < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return null;
  }
  return { id: row.id, orgId: row.org_id, name: row.name, email: row.email, role: row.role };
}

// ---- Middleware -----------------------------------------------------------

export const requireUser = (ctx) => {
  if (!ctx.user) throw unauthorized();
};

const ROLE_RANK = { agent: 1, admin: 2, owner: 3 };
export const requireRole = (role) => (ctx) => {
  if (!ctx.user) throw unauthorized();
  if (ROLE_RANK[ctx.user.role] < ROLE_RANK[role]) throw forbidden();
};

/** Authenticate public REST API calls via `Authorization: Bearer dk_live_...`. */
export const requireApiKey = (ctx) => {
  const header = ctx.req.headers.authorization || '';
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m) throw unauthorized('Missing API key. Send "Authorization: Bearer <key>".');
  const key = ctx.db.prepare('SELECT id, org_id FROM api_keys WHERE key_hash = ?').get(sha256(m[1]));
  if (!key) throw unauthorized('Invalid API key');
  const org = ctx.db.prepare('SELECT plan FROM organizations WHERE id = ?').get(key.org_id);
  if (!getPlan(org.plan).api) throw new HttpError(402, 'API access requires the Pro or Business plan');
  ctx.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), key.id);
  ctx.apiOrgId = key.org_id;
};
