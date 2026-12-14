# Repository Guidelines

## 1. Product

- Deskora is a multi-tenant help desk for growing small and midsize businesses that need branded customer portals and a shared support inbox.

## 2. Users & channels

- The person who registers a workspace becomes its owner. Only the owner can change its plan. Owners and admins can configure the portal, invite agents and admins, manage API keys, and inspect the email outbox.
- Agents use the shared inbox to create, prioritize, assign, and resolve tickets. They can reply to customers, add notes visible only to the team, and set personal follow-up reminders.
- Customers submit the portal form without an account. A honeypot filters spam. A private ticket link lets customers track the conversation, reply until the ticket is closed, reopen a resolved ticket, and rate a resolved or closed ticket from 1 to 5 stars.
- Tickets can also come from integrations using the workspace’s API keys. Email notifications go to a simulated outbox. Live email delivery, inbound email intake, and WhatsApp are unavailable in v0.

## 3. What exists now

- Public screens cover landing (`/`), login (`/login`), signup (`/signup`), invite acceptance (`/invite/:token`), and page not found.
- The help form at `/portal/:slug` confirms submission with a ticket number and private link.
- Customers track, reply to, reopen, and rate resolved tickets (1–5 stars) at `/portal/:slug/t/:token`.
- The overview at `/app` shows metrics and a 14-day chart. Filter `/app/tickets` by status, priority, assignee, or category, or search the queue.
- Ticket detail at `/app/tickets/:number` includes metadata controls, replies, saved templates, internal notes, and private follow-up reminders.
- Manage members and invitations within plan seat limits at `/app/team`. Set portal colors, welcome text, and categories at `/app/settings`.
- Manage keys for `/api/v1/tickets` at `/app/api`, select Free, Pro, or Business at `/app/billing`, and inspect the outbox at `/app/emails`.

## 4. Tech & structure

- Use Node.js 22.5.0 or newer, ES modules, and built-in SQLite (`node:sqlite`, `DatabaseSync`).
- `src/server.js` provides `createApp({ dbFile, limits })`, serves static assets, and handles browser-route fallback.
- `src/config.js` reads `PORT`, `HOST`, `APP_URL`, `DATABASE_FILE`, `LOG_EMAILS`, and `NODE_ENV`.
- `src/db.js` defines the schema for organizations, users, sessions, invites, tickets, messages, and reply templates.
- SQLite writes to `data/deskora.db` by default, with local `-wal` and `-shm` files. Override the path with `DATABASE_FILE`.
- `src/http.js` handles routing, JSON parsing, HTTP errors, security headers, static files, and in-memory rate limits.
- `src/routes/` groups handlers in `auth.js`, `portal.js`, `tickets.js`, `admin.js`, and `api-v1.js`.
- `src/auth.js`, `src/tickets.js`, `src/plans.js`, and `src/mailer.js` handle authentication, ticket logic, plan limits, and simulated mail.
- AI calls stay in server-side `src/ai-*.js`; `src/ai-summary.js` summarizes recent public ticket messages without exposing the key to the browser.
- Demo tickets live in `samples` in `src/seed.js`. The optional local `src/seed-feature-lab.js` holds additional scenarios in `cases`.
- `public/index.html` loads the browser app. Find styles in `public/css/app.css`, shared helpers in `public/js/lib.js`, and routes in `public/js/main.js`.
- Find screen implementations in `public/js/views/`, principally `public.js`, `portal.js`, `tickets.js`, and `settings.js`.

## 5. How to run & test

- Run `npm run seed` to populate the Acme demo workspace.
- Run `npm start` to serve the app at `http://127.0.0.1:3000` by default, or `npm run dev` for watch mode.
- Run `npm test` to run every `test/*.test.js` file (`api.test.js`, `copilot.test.js`, `summary.test.js`). It uses `node:test`, in-memory SQLite, and mocked AI calls, so no key is needed.
- Copy `.env.example` to `.env` and set `GEMINI_API_KEY` locally to try live AI actions; the app still starts without it and reports unavailable AI actions.
- Log in as the Acme demo user printed by `npm run seed`, open a ticket, and try the AI buttons; an agent always decides what to send.

## 6. Team workflow

- **Layan** owns customer communication. Help agents reply quickly and mark the ticket as answered when they reply.
- **Ranim Al Yassin** owns frontend and customer flow, including the confirmation page that shows the ticket number.
- **Mariana** leads TriTokens and its API work, including the ticket status queue and priority filtering.
- Never work on or force-push `main`. Use one branch per feature, such as `agents-use-saved-replies`.
- Use a short, descriptive branch name such as `feat/<short-name>` or `fix/<short-name>`.
- Keep commits small and focused. Use short imperative subjects.
- Open a pull request against `main`, report passing tests, and get team review before merging.

## 7. Rules for the agent

- Read the affected files and show a plan covering intended edits, behavior, and verification before writing code.
- Clarify ambiguous requirements or user flows. Keep edits in scope and preserve unrelated work.
- Use Node.js built-ins and vanilla browser ES modules and CSS. Never add third-party dependencies, frameworks, bundlers, or build tools.
- Include `.js` on relative imports.
- Scope workspace reads and writes by `org_id`, enforce role checks, and keep internal notes private.
- Validate inputs with `src/validate.js` and throw `HttpError` with the appropriate status and optional `details`.
- Preserve JSON content-type checks, rate limits, and static path-traversal guards.
- Update English, Arabic, and Turkish strings in `public/js/i18n.js` when user-facing text changes.
- Add or update `test/*.test.js` for API or behavior changes. Run the suite after the final edit and report the actual result.
- Never commit credentials, personal data, or local databases. Keep `.DS_Store` out of commits unless explicitly requested.

## 8. AI features

| Feature | Built by | Branch | Status |
| --- | --- | --- | --- |
| AI Draft reply | Layan | `ai/layan-draft-reply` | Merged into `main` |
| AI Ticket summary | Ranim Al Yassin | `ai/ranim-ticket-summary` | Merged into `main` (PR #19) |
| AI Sentiment, AI Translate, and Admin & Agent Copilot | Mariana | `ai/mariana-sentiment`, `ai/mariana-translate`, `ai/mariana-assistant` | Merged into `main` |

- These features have different purposes, so no shoot-out was needed.
- Use Google Gemini; the current code requests `gemini-3.5-flash-lite`. Confirm model access with your provider before the live demo.
- Treat screenshots labeled mocked provider as UI test evidence, not proof of a live AI response.
- Keep AI suggestions read-only until a human agent confirms an action or sends a reply.
