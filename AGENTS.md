# Repository Guidelines

## 1. Product

- Deskora is a help desk for companies that need a branded customer portal and a shared ticket queue for their support team.

## 2. Users & channels

- Owners and admins manage the workspace, team, and portal settings.
- Agents triage tickets, reply to customers, add private notes, and resolve cases.
- End customers submit the portal help form and use a private link to track tickets and reply.
- Email notifications appear in the local outbox. v0 has no live email delivery, inbound email intake, or WhatsApp integration.

## 3. What exists now

- Public pages include landing, login, signup, invitation acceptance, and page not found.
- The customer portal includes the help form, submission confirmation, and private ticket conversation.
- The agent workspace includes the overview, ticket queue, and ticket detail.
- Workspace management includes team, settings, API keys, billing, and email log.

## 4. Tech & structure

- Start with `src/server.js` for the Node.js server, `src/routes/` for endpoints, and `src/db.js` for SQLite setup.
- Find browser routes in `public/js/main.js`, screens in `public/js/views/`, and styles in `public/css/app.css`.
- Find demo tickets in the `samples` array in `src/seed.js` and additional local scenarios in `cases` in `src/seed-feature-lab.js`.
- Seed scripts write to `data/deskora.db` by default. API tests in `test/api.test.js` use an in-memory database.

## 5. How to run & test

- Use Node.js 22.5.0 or newer.
- Run `npm run seed` to populate the demo workspace.
- Run `npm run dev` for watch mode or `npm start` for a normal server start.
- Run `npm test` for the API integration suite.

## 6. Team workflow

- **Layan** owns customer communication.
  - Let agents reply quickly and mark the ticket as answered when they reply.
- **Ranim Al Yassin** owns frontend and customer flow.
  - Show customers their ticket number on the confirmation page.
- **Mariana** leads the team and directs API work.
- Never work on `main`.
- Create one branch per feature, as in `agents-use-saved-replies`.
- Write focused commits with short imperative subjects.
- Open a pull request, report test results, and merge the feature into `main` through the pull request.

## 7. Rules for the agent

- Read the affected files and show a plan before writing code.
- Limit edits to the requested feature and preserve unrelated work.
- Never expose another workspace’s tickets or show private agent notes to customers.
- Never commit credentials, personal data, or local databases.
