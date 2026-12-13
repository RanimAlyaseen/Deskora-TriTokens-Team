import { tr } from '../i18n.js';
import { html, mount, $, api, navigate, session, setSession, loadSession, initials, cap } from '../lib.js';
import { mountCopilot, unmountCopilot } from './copilot.js';

const NAV = [
  ['/app', 'Overview', '◧'],
  ['/app/tickets', 'Tickets', '✉'],
  ['/app/team', 'Team', '☺'],
  ['/app/settings', 'Portal settings', '⚙', 'admin'],
  ['/app/api', 'API', '⌘', 'admin'],
  ['/app/billing', 'Billing', '$'],
  ['/app/emails', 'Email log', '✎', 'admin'],
];
const RANK = { agent: 1, admin: 2, owner: 3 };
export const isAdmin = () => RANK[session.user?.role] >= 2;

/** Guard + render the authenticated app layout; returns the content element. */
export async function appShell(app, active, title) {
  if (!session.loaded) await loadSession();
  if (!session.user) {
    unmountCopilot();
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
    return null;
  }
  const { user, org } = session;
  const portalUrl = `/portal/${org.slug}`;
  mount(app, html`<div class="app-layout">
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-top">
        <a href="/app" class="logo"><span class="logo-mark">D</span>Deskora</a>
        <div class="org-chip"><span>${org.name}</span><span class="plan-pill plan-${org.plan}">${cap(org.plan)}</span></div>
      </div>
      <nav class="side-nav">
        ${NAV.filter(([, , , role]) => !role || RANK[user.role] >= RANK[role]).map(([href, label, icon]) => html`
          <a href="${href}" class="${active === href ? 'active' : ''}"><span class="nav-icon">${icon}</span>${tr(label)}</a>`)}
      </nav>
      <a class="portal-link" href="${portalUrl}" target="_blank" rel="noopener">${tr("↗ View customer portal")}</a>
      <div class="sidebar-user">
        <span class="avatar">${initials(user.name)}</span>
        <div class="who"><b>${user.name}</b><span>${cap(user.role)}</span></div>
        <button class="icon-btn" id="logout" title="${tr("Log out")}">⎋</button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn menu-btn" id="menu" aria-label="${tr("Menu")}">☰</button>
        <h1>${tr(title)}</h1>
        <div class="topbar-actions" id="topbar-actions"></div>
      </header>
      <div class="content" id="content"><div class="loading">${tr("Loading…")}</div></div>
    </div>
  </div>`);
  $('#logout').addEventListener('click', async () => {
    await api('POST', '/api/auth/logout');
    unmountCopilot();
    setSession(null);
    navigate('/login');
  });
  $('#menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  mountCopilot();
  return $('#content');
}

/** Refresh session (e.g. after plan or org name changes) without a full reload. */
export async function refreshSession() {
  await loadSession();
}
