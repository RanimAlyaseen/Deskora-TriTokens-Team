# Deskora — Agent Instructions

## 1. Product: What It Is & Who Buys It

**Deskora** is a multi-tenant customer support help desk SaaS. Each company gets a branded support portal where customers submit requests, track their ticket status, converse with support staff, and rate resolved tickets, while teams manage everything in one shared inbox.

**Target buyers**: Growing small-to-midsize businesses and support teams that want a lightweight, self-contained help desk with branded portals, role-based team access, and tiered SaaS plans (`Free`, `Pro`, `Business`).

---

## 2. Users & Channels

### Users & Roles
- **Workspace Owners & Admins (`owner`, `admin`)**: Sign up the company, customize portal branding/categories, invite and manage team members, configure API keys, and manage billing plans.
- **Support Agents (`agent`)**: Triage the ticket queue, update status/priority/assignee, write internal notes, and send public replies to customers.
- **End Customers**: Unauthenticated portal visitors who submit support requests, view ticket confirmation/status via a private tracking link, reply to agents, and submit 1–5 star CSAT ratings once resolved.

### Channels
- **Help Form (implemented in v0)**: Branded public portal at `/portal/:slug` with spam honeypot protection.
- **Email (simulated in v0)**: Outbound notifications and ticket updates logged to `src/mailer.js` and viewable in `/app/emails` (not yet connected to an external SMTP provider).
- **WhatsApp (planned / not yet in v0)**: Target messaging channel for future integration; not currently implemented in `src/`.

---

## 3. What Exists Now: v0 Screens

All routes are handled client-side in `public/js/main.js` and rendered by `public/js/views/`:

- **Public & Auth (`public/js/views/public.js`)**
  - `/` — Marketing landing page
  - `/login` — Agent/admin sign-in
  - `/signup` — Company workspace registration
  - `/invite/:token` — Team member invite acceptance
- **Customer Portal (`public/js/views/portal.js`)**
  - `/portal/:slug` — Branded customer help form
  - `/portal/:slug/t/:token` — Ticket confirmation (`#number` + private link), conversation thread, reopen, and 1–5 star CSAT rating
- **Agent Workspace (`public/js/views/tickets.js`)**
  - `/app` — Overview metrics & 14-day ticket chart
  - `/app/tickets` — Filterable/searchable ticket queue (status, priority, assignee, category)
  - `/app/tickets/:number` — Ticket detail view, customer replies, saved reply templates, internal notes, and metadata controls
- **Admin & Workspace Settings (`public/js/views/settings.js`)**
  - `/app/team` — Team member list and invitations (enforces plan seat limits)
  - `/app/settings` — Portal brand color, welcome message, and ticket categories
  - `/app/api` — Workspace API keys & `/api/v1/tickets` REST API access
  - `/app/billing` — Plan management (`Free`, `Pro`, `Business`)
  - `/app/emails` — In-app simulated email outbox log

---

## 4. Tech & Structure

- **Runtime**: Node.js `>= 22.5.0` with ESM (`"type": "module"`) and built-in SQLite (`node:sqlite` / `DatabaseSync`).
- **Zero-dependency stack**: No third-party npm packages, no frontend framework, and no bundler/build step.
- **Where data lives**: SQLite database file at `data/deskora.db` (override via `DATABASE_FILE` env var; tests use `:memory:`). Schema is defined in `src/db.js` (`organizations`, `users`, `sessions`, `invites`, `reply_templates`, `tickets`, `messages`, etc.).

### Repository Layout
- `src/server.js` — `createApp({ dbFile, limits })`, HTTP lifecycle, static file serving, and SPA fallback for non-`/api/*` routes.
- `src/config.js` — Environment configuration (`PORT`, `HOST`, `APP_URL`, `DATABASE_FILE`, `LOG_EMAILS`, `NODE_ENV`).
- `src/db.js` — SQLite connection and schema initialization.
- `src/http.js` — Custom `Router`, `HttpError`, JSON body parser, security headers, static server, and in-memory `rateLimiter`.
- `src/auth.js`, `src/tickets.js`, `src/validate.js`, `src/plans.js`, `src/mailer.js`, `src/seed.js` — Domain logic, input validation, plan limits, simulated mailer, and demo seed script.
- `src/routes/` — API route handlers: `auth.js`, `portal.js`, `tickets.js`, `admin.js`, `api-v1.js`.
- `public/` — Vanilla SPA (`index.html`, `css/app.css`, `js/main.js`, `js/lib.js`, `js/i18n.js` for `en`/`ar`/`tr`, and `js/views/`).
- `test/api.test.js` — Integration tests using `node:test` and `node:assert/strict`.
- `data/` — Local SQLite database files (`deskora.db`, `-wal`, `-shm`).

---

## 5. How to Run & Test

```bash
# Seed the demo workspace (Acme Inc.: owner@acme.test / password123)
npm run seed

# Start the server (default http://127.0.0.1:3000)
npm start

# Start with auto-reload during development
npm run dev

# Run the integration test suite (uses in-memory SQLite)
npm test
```

> Note: `npm test` binds an ephemeral local TCP port (`127.0.0.1:0`) to test HTTP endpoints.

---

## 6. Team Workflow

### Team Members (`TriTokens`)
- **Marianna Ebdah** — Team Leader & API Lead (Ticket status queue and priority filtering)
- **Ranim Alyasein** — Frontend & customer flow (Ticket confirmation page)
- **Layan Eideh** — Customer communication owner (Reply to customer request)

### Branches, Commits & Merging
- **Never commit directly to `main`**: Create a feature branch for each task/feature (e.g. `feat/<short-name>` or `fix/<short-name>`).
- **Commits**: Keep commits small, focused, and descriptive of the change. Do not commit local database state (`data/*.db*`) or `.DS_Store` unless intentionally requested.
- **Merging**: Open a pull request against `main`, ensure `npm test` passes, and get team review before merging.

---

## 7. Rules for the Agent

### Plan First
- Before editing code on non-trivial tasks, inspect the relevant files and state a brief plan (which files will change, what behavior is added/updated, and how it will be verified).
- Ask clarifying questions if requirements or UX expectations are ambiguous.

### Coding Limits & Conventions
- **Zero dependencies**: Do not install third-party npm packages or introduce build tools/bundlers. Use Node.js built-ins (`node:*`) and vanilla browser ES modules/CSS.
- **ESM imports**: Always include `.js` extensions on relative imports.
- **Multi-tenant isolation**: Scope every workspace query and mutation by `org_id` and enforce role checks (`owner`, `admin`, `agent`).
- **Validation & errors**: Validate inputs in `src/validate.js` and throw `HttpError` with an appropriate HTTP status and optional `details`.
- **i18n**: Update all supported languages (`en`, `ar`, `tr`) in `public/js/i18n.js` whenever adding or changing user-facing strings.
- **Tests**: Add or update integration tests in `test/*.test.js` for API or behavior changes and run `npm test` after edits.

### What Never to Do
- **Never** add third-party dependencies to `package.json` or `public/`.
- **Never** bypass `org_id` tenant scoping, role checks, JSON `content-type` checks (CSRF defense), rate limiters, or static path-traversal guards.
- **Never** commit directly to `main`, force-push `main`, or commit local `data/*.db*` / secrets.
- **Never** fabricate test results or claim a check passed without running it after the final edit.
