import { html, mount, $, api, bindForm, navigate, setSession, session, setTitle } from '../lib.js';

const logo = html`<a href="/" class="logo"><span class="logo-mark">D</span>Deskora</a>`;

function publicNav() {
  return html`<header class="site-nav">
    <div class="container nav-inner">
      ${logo}
      <nav>
        <a href="/#features">Features</a>
        <a href="/#pricing">Pricing</a>
        <a href="/portal/acme" class="hide-sm">Demo portal</a>
        ${session.user
          ? html`<a href="/app" class="btn btn-sm">Open dashboard</a>`
          : html`<a href="/login">Log in</a><a href="/signup" class="btn btn-sm">Start free</a>`}
      </nav>
    </div>
  </header>`;
}

export function landingPage({ app }) {
  setTitle('');
  mount(app, html`
    ${publicNav()}
    <section class="hero">
      <div class="container hero-inner">
        <div>
          <span class="eyebrow">Help desk for growing teams</span>
          <h1>Every customer request, <span class="grad">answered.</span></h1>
          <p class="lead">Give your customers a branded support portal to submit tickets with their email, subject and description —
            and give your team one shared inbox to triage, reply and resolve.</p>
          <div class="hero-cta">
            <a href="/signup" class="btn btn-lg">Create your help desk — free</a>
            <a href="/portal/acme" class="btn btn-lg btn-ghost">Try the customer portal</a>
          </div>
          <p class="muted small">No credit card required · Set up in 60 seconds</p>
        </div>
        <div class="hero-mock" aria-hidden="true">
          <div class="mock-window">
            <div class="mock-bar"><i></i><i></i><i></i></div>
            <div class="mock-row"><span class="badge prio-urgent"><i></i>Urgent</span><b>Can't log into my account</b><span class="badge status-open">Open</span></div>
            <div class="mock-row"><span class="badge prio-high"><i></i>High</span><b>Charged twice for November</b><span class="badge status-open">Open</span></div>
            <div class="mock-row"><span class="badge prio-normal"><i></i>Normal</span><b>Export to CSV is empty</b><span class="badge status-pending">Pending</span></div>
            <div class="mock-row"><span class="badge prio-low"><i></i>Low</span><b>How do I add a teammate?</b><span class="badge status-resolved">Resolved</span></div>
          </div>
        </div>
      </div>
    </section>

    <section id="features" class="section">
      <div class="container">
        <h2 class="section-title">Everything you need to support customers</h2>
        <div class="grid-3">
          ${[
            ['🌐', 'Branded customer portal', 'Each workspace gets its own portal at /portal/your-company with your color and welcome message.'],
            ['🎫', 'Ticket numbers & confirmation', 'Customers instantly get a ticket number, a private link and an email confirmation.'],
            ['📥', 'Shared team inbox', 'Filter the queue by status, priority, assignee or category. Search by subject, email or #number.'],
            ['💬', 'Conversations', 'Reply to customers, keep internal notes private, and get notified when customers respond.'],
            ['⭐', 'CSAT ratings', 'Customers rate the help they received once a ticket is resolved.'],
            ['🔌', 'REST API', 'Create and update tickets from your own product with workspace API keys.'],
          ].map(([icon, title, body]) => html`<div class="feature"><div class="feature-icon">${icon}</div><h3>${title}</h3><p>${body}</p></div>`)}
        </div>
      </div>
    </section>

    <section id="pricing" class="section alt">
      <div class="container">
        <h2 class="section-title">Simple, transparent pricing</h2>
        <div class="grid-3 pricing">
          ${[
            ['Free', 0, ['2 agents', '100 tickets / month', 'Branded portal', 'Email notifications'], false],
            ['Pro', 29, ['10 agents', 'Unlimited tickets', 'REST API & keys', 'Internal notes & CSAT'], true],
            ['Business', 99, ['Unlimited agents', 'Unlimited tickets', 'REST API & keys', 'Priority support'], false],
          ].map(([name, price, feats, featured]) => html`
            <div class="price-card ${featured ? 'featured' : ''}">
              ${featured ? html`<span class="ribbon">Most popular</span>` : ''}
              <h3>${name}</h3>
              <p class="price">$${price}<span>/month</span></p>
              <ul>${feats.map((f) => html`<li>${f}</li>`)}</ul>
              <a href="/signup" class="btn ${featured ? '' : 'btn-ghost'} btn-block">Get started</a>
            </div>`)}
        </div>
      </div>
    </section>

    <footer class="site-footer"><div class="container">© ${new Date().getFullYear()} Deskora · Built by the Deskorias Squad</div></footer>
  `);
}

function authShell(title, subtitle, body) {
  return html`<div class="auth-page">
    <div class="auth-card">
      <div class="auth-logo">${logo}</div>
      <h1>${title}</h1>
      <p class="muted">${subtitle}</p>
      ${body}
    </div>
  </div>`;
}

export function loginPage({ app, query }) {
  if (session.user) return navigate('/app', { replace: true });
  setTitle('Log in');
  mount(app, authShell('Welcome back', 'Log in to your support workspace.', html`
    <form id="login" class="stack" novalidate>
      <div class="form-error" hidden></div>
      <label>Work email<input name="email" type="email" autocomplete="email" required autofocus /></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required /></label>
      <button type="submit" class="btn btn-block">Log in</button>
    </form>
    <p class="auth-alt">New to Deskora? <a href="/signup">Create a workspace</a></p>
    <p class="auth-alt muted small">Demo: owner@acme.test / password123 (after <code>npm run seed</code>)</p>`));
  bindForm($('#login'), async (data) => {
    setSession(await api('POST', '/api/auth/login', data));
    navigate(query.get('next') || '/app', { replace: true });
  });
}

export function signupPage({ app }) {
  if (session.user) return navigate('/app', { replace: true });
  setTitle('Sign up');
  mount(app, authShell('Create your help desk', 'Free forever for small teams. Upgrade anytime.', html`
    <form id="signup" class="stack" novalidate>
      <div class="form-error" hidden></div>
      <label>Company name<input name="orgName" required maxlength="80" placeholder="Acme Inc." autofocus /></label>
      <p class="hint" id="slug-preview">Your portal: <code>/portal/…</code></p>
      <label>Your name<input name="name" required maxlength="80" autocomplete="name" /></label>
      <label>Work email<input name="email" type="email" required autocomplete="email" /></label>
      <label>Password<input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters" /></label>
      <button type="submit" class="btn btn-block">Create workspace</button>
    </form>
    <p class="auth-alt">Already have an account? <a href="/login">Log in</a></p>`));
  const preview = $('#slug-preview code');
  $('#signup').elements.orgName.addEventListener('input', (e) => {
    const s = e.target.value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    preview.textContent = `/portal/${s || '…'}`;
  });
  bindForm($('#signup'), async (data) => {
    setSession(await api('POST', '/api/auth/signup', data));
    navigate('/app?welcome=1', { replace: true });
  });
}

export async function invitePage({ app, params }) {
  setTitle('Join your team');
  let invite;
  try {
    invite = await api('GET', `/api/invites/${encodeURIComponent(params.token)}`);
  } catch (err) {
    return mount(app, authShell('Invitation unavailable', err.message, html`<a href="/login" class="btn btn-block">Go to login</a>`));
  }
  mount(app, authShell(`Join ${invite.orgName}`, `You've been invited as ${invite.role === 'admin' ? 'an admin' : 'an agent'}.`, html`
    <form id="accept" class="stack" novalidate>
      <div class="form-error" hidden></div>
      <label>Email<input value="${invite.email}" disabled /></label>
      <label>Your name<input name="name" required maxlength="80" autofocus /></label>
      <label>Choose a password<input name="password" type="password" required minlength="8" autocomplete="new-password" /></label>
      <button type="submit" class="btn btn-block">Accept invitation</button>
    </form>`));
  bindForm($('#accept'), async (data) => {
    setSession(await api('POST', `/api/invites/${encodeURIComponent(params.token)}/accept`, data));
    navigate('/app', { replace: true });
  });
}

export function notFoundPage({ app }) {
  setTitle('Not found');
  mount(app, html`${publicNav()}<div class="center-page"><div class="card narrow center">
    <h1>404</h1><p class="muted">We couldn't find that page.</p><a href="/" class="btn">Back home</a></div></div>`);
}
