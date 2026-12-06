Team: TriTokens

# Deskora team repo

This is our Week 2 team repository. Each person will write her own section on her own branch. We will choose the final team name when we merge the branches.

## Ranim Alyasein

Role: Frontend and customer flow

Feature I want to own: Ticket confirmation page, so customers can see their ticket number after asking for help.


## Layan Eideh

Role: Customer communication owner

Feature I want to own: Reply to a customer request, so support agents can answer customers quickly and each ticket is marked as answered.

## Marianna Ebdah

Role: Team Leader & API Lead

Feature I want to own: Ticket status queue and priority filtering

---

## Deskora — Multi-Tenant Help Desk SaaS

Deskora is a zero-dependency Node.js + SQLite help desk SaaS. Each company gets a branded customer support portal where customers submit tickets with their email, subject, and description, receive a ticket number and private tracking link, converse with agents, and rate resolved tickets.

### Requirements

- Node.js `>= 22.5.0` (uses built-in `node:sqlite`)

### Quick Start

```bash
# Seed a demo workspace (Acme Inc.)
npm run seed

# Start the server
npm start
```

Open:
- **Landing & agent app:** `http://localhost:3000`
- **Demo login:** `owner@acme.test` / `password123`
- **Demo customer portal:** `http://localhost:3000/portal/acme`

### Scripts

- `npm start` — Run the server (`PORT=3000` by default)
- `npm run dev` — Run with `--watch`
- `npm run seed` — Seed the `acme` demo workspace
- `npm test` — Run the API & integration test suite

### Features

- **Customer Portal (`/portal/:slug`)**: Branded per-company portal with customizable color, welcome message, categories, spam honeypot, ticket confirmation page (`#number` + private link), two-way conversation thread, and 1–5 star CSAT rating after resolution.
- **Agent Workspace (`/app`)**: Overview metrics & 14-day chart, filterable/searchable ticket queue (status, priority, assignee, category), internal notes vs. public customer replies, and automatic assignment on first reply.
- **Multi-Tenant SaaS**: Company signup, role-based access (`owner`, `admin`, `agent`), team invitations with plan seat limits, simulated billing plans (`Free`, `Pro`, `Business`), workspace API keys + `/api/v1/tickets` REST API, and an in-app email outbox log.

