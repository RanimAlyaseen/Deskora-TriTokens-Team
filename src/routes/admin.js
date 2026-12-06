import { tx, now } from '../db.js';
import { badRequest, forbidden, HttpError, notFound } from '../http.js';
import { requireRole, requireUser, randomToken, sha256 } from '../auth.js';
import { validate } from '../validate.js';
import { sendEmail } from '../mailer.js';
import { config } from '../config.js';
import { PLANS, getPlan } from '../plans.js';
import { orgDto, usage } from '../tickets.js';

const getOrg = (ctx) => ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.orgId);

/** Workspace administration: settings, team, API keys, billing, email log. */
export function registerAdminRoutes(router) {
  // ---- Workspace settings ---------------------------------------------------
  router.get('/api/org', requireUser, (ctx) => ({ org: orgDto(getOrg(ctx), { full: true }) }));

  router.patch('/api/org', requireRole('admin'), (ctx) => {
    const data = validate(ctx.body, {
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
    if (sets.length) ctx.db.prepare(`UPDATE organizations SET ${sets.join(', ')} WHERE id = ?`).run(...vals, ctx.user.orgId);
    return { org: orgDto(getOrg(ctx), { full: true }) };
  });

  // ---- Team -----------------------------------------------------------------
  router.get('/api/team', requireUser, (ctx) => {
    const members = ctx.db
      .prepare(
        `SELECT u.id, u.name, u.email, u.role, u.created_at AS createdAt,
                (SELECT COUNT(*) FROM tickets t WHERE t.assignee_id = u.id AND t.status IN ('open','pending')) AS openTickets
           FROM users u WHERE u.org_id = ? AND u.active = 1 ORDER BY u.created_at`,
      )
      .all(ctx.user.orgId);
    const invites = ctx.db
      .prepare('SELECT id, email, role, expires_at AS expiresAt, created_at AS createdAt FROM invites WHERE org_id = ? AND expires_at > ? ORDER BY created_at DESC')
      .all(ctx.user.orgId, now());
    return { members: members.map((m) => ({ ...m })), invites: invites.map((i) => ({ ...i })) };
  });

  router.post('/api/team/invites', requireRole('admin'), (ctx) => {
    const data = validate(ctx.body, {
      email: { type: 'email', required: true },
      role: { type: 'enum', values: ['admin', 'agent'], required: true },
    });
    const { db } = ctx;
    const org = getOrg(ctx);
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
    return [201, { ok: true, inviteUrl: link }];
  });

  router.delete('/api/team/invites/:id', requireRole('admin'), (ctx) => {
    const r = ctx.db.prepare('DELETE FROM invites WHERE id = ? AND org_id = ?').run(Number(ctx.params.id), ctx.user.orgId);
    if (!r.changes) throw notFound('Invite not found');
    return { ok: true };
  });

  router.patch('/api/team/:id', requireRole('admin'), (ctx) => {
    const { role } = validate(ctx.body, { role: { type: 'enum', values: ['admin', 'agent'], required: true } });
    const member = ctx.db.prepare('SELECT * FROM users WHERE id = ? AND org_id = ? AND active = 1').get(Number(ctx.params.id), ctx.user.orgId);
    if (!member) throw notFound('Team member not found');
    if (member.role === 'owner') throw forbidden("The owner's role can't be changed");
    ctx.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, member.id);
    return { ok: true };
  });

  router.delete('/api/team/:id', requireRole('admin'), (ctx) => {
    const { db } = ctx;
    const member = db.prepare('SELECT * FROM users WHERE id = ? AND org_id = ? AND active = 1').get(Number(ctx.params.id), ctx.user.orgId);
    if (!member) throw notFound('Team member not found');
    if (member.role === 'owner') throw forbidden('The workspace owner cannot be removed');
    if (member.id === ctx.user.id) throw badRequest("You can't remove yourself");
    tx(db, () => {
      db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(member.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(member.id);
      db.prepare(`UPDATE tickets SET assignee_id = NULL WHERE assignee_id = ? AND status IN ('open','pending')`).run(member.id);
    });
    return { ok: true };
  });

  // ---- API keys -------------------------------------------------------------
  router.get('/api/api-keys', requireRole('admin'), (ctx) => ({
    keys: ctx.db
      .prepare('SELECT id, name, prefix, last_used_at AS lastUsedAt, created_at AS createdAt FROM api_keys WHERE org_id = ? ORDER BY created_at DESC')
      .all(ctx.user.orgId)
      .map((k) => ({ ...k })),
  }));

  router.post('/api/api-keys', requireRole('admin'), (ctx) => {
    const org = getOrg(ctx);
    if (!getPlan(org.plan).api) throw new HttpError(402, 'API access requires the Pro or Business plan');
    const { name } = validate(ctx.body, { name: { type: 'string', required: true, max: 60, label: 'Key name' } });
    const secret = `dk_live_${randomToken(24)}`;
    ctx.db.prepare('INSERT INTO api_keys (org_id, name, prefix, key_hash, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(org.id, name, secret.slice(0, 12), sha256(secret), ctx.user.id);
    // The full secret is only ever shown once.
    return [201, { key: secret }];
  });

  router.delete('/api/api-keys/:id', requireRole('admin'), (ctx) => {
    const r = ctx.db.prepare('DELETE FROM api_keys WHERE id = ? AND org_id = ?').run(Number(ctx.params.id), ctx.user.orgId);
    if (!r.changes) throw notFound('API key not found');
    return { ok: true };
  });

  // ---- Billing (simulated — plug in Stripe Checkout / Billing Portal here) ---
  router.get('/api/billing', requireUser, (ctx) => {
    const org = getOrg(ctx);
    return { currentPlan: org.plan, plans: Object.values(PLANS), usage: usage(ctx.db, org) };
  });

  router.post('/api/billing/plan', requireRole('owner'), (ctx) => {
    const { plan } = validate(ctx.body, { plan: { type: 'enum', values: Object.keys(PLANS), required: true } });
    const org = getOrg(ctx);
    const u = usage(ctx.db, org);
    const target = PLANS[plan];
    if (target.agents !== null && u.agents > target.agents) {
      throw badRequest(`The ${target.name} plan allows ${target.agents} agents — remove teammates before downgrading.`);
    }
    ctx.db.prepare('UPDATE organizations SET plan = ? WHERE id = ?').run(plan, org.id);
    if (!target.api) ctx.db.prepare('DELETE FROM api_keys WHERE org_id = ?').run(org.id);
    return { currentPlan: plan, plans: Object.values(PLANS), usage: usage(ctx.db, getOrg(ctx)) };
  });

  // ---- Email log ------------------------------------------------------------
  router.get('/api/emails', requireRole('admin'), (ctx) => ({
    emails: ctx.db
      .prepare('SELECT id, to_email AS "to", subject, body, created_at AS createdAt FROM outbox WHERE org_id = ? ORDER BY id DESC LIMIT 100')
      .all(ctx.user.orgId)
      .map((e) => ({ ...e })),
  }));
}
