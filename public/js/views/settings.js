import { tr } from '../i18n.js';
import { html, mount, $, $$, api, toast, bindForm, session, setTitle, fmtDate, timeAgo, cap, initials, escape } from '../lib.js';
import { appShell, isAdmin, refreshSession } from './shell.js';
import { invalidateTeam } from './tickets.js';

// ---- Portal settings --------------------------------------------------------
export async function settingsPage({ app }) {
  setTitle('Portal settings');
  const content = await appShell(app, '/app/settings', 'Portal settings');
  if (!content) return;
  const { org } = await api('GET', '/api/org');
  const portalUrl = `${location.origin}/portal/${org.slug}`;
  mount(content, html`<div class="grid-2-1">
    <form id="org-form" class="card stack">
      <h3>${tr("Workspace & portal")}</h3>
      <div class="form-error" hidden></div>
      <label>${tr("Company name")}<input name="name" value="${org.name}" maxlength="80" required /></label>
      <label>${tr("Portal welcome message")}<input name="welcomeMessage" value="${org.welcomeMessage}" maxlength="300" /></label>
      <label>${tr("Brand color")}
        <div class="color-row"><input type="color" name="brandColor" value="${org.brandColor}" /><code id="color-val">${org.brandColor}</code></div></label>
      <label>${tr("Ticket categories")} <span class="muted small">${tr("(one per line — shown as \"What is this about?\" on the portal)")}</span>
        <textarea name="categories" rows="5">${org.categories.join('\n')}</textarea></label>
      <div class="row-end"><button type="submit" class="btn">${tr("Save changes")}</button></div>
    </form>
    <div class="stack">
      <div class="card">
        <h3>${tr("Your customer portal")}</h3>
        <p class="muted small">${tr("Link to this from your website, app and email signature.")}</p>
        <div class="copy-row"><input readonly value="${portalUrl}" /><button class="btn btn-sm" id="copy">${tr("Copy")}</button></div>
        <a href="/portal/${org.slug}" target="_blank" rel="noopener" class="small">${tr("↗ Open portal")}</a>
      </div>
      <div class="card">
        <h3>${tr("Preview")}</h3>
        <div class="brand-preview" id="preview"><div class="bp-head">${tr("{0} Support", org.name)}</div><div class="bp-body">${org.welcomeMessage}<span class="bp-btn">${tr("Submit request")}</span></div></div>
      </div>
    </div>
  </div>`);
  const form = $('#org-form');
  const preview = $('#preview');
  const sync = () => {
    preview.style.setProperty('--brand', form.elements.brandColor.value);
    $('#color-val').textContent = form.elements.brandColor.value;
    $('.bp-head', preview).textContent = tr("{0} Support", form.elements.name.value);
    $('.bp-body', preview).firstChild.textContent = form.elements.welcomeMessage.value;
  };
  sync();
  form.addEventListener('input', sync);
  $('#copy').addEventListener('click', async () => { await navigator.clipboard?.writeText(portalUrl); toast('Copied'); });
  bindForm(form, async (d) => {
    await api('PATCH', '/api/org', { ...d, categories: d.categories.split('\n').map((s) => s.trim()).filter(Boolean) });
    await refreshSession();
    toast('Settings saved');
    settingsPage({ app });
  });
}

// ---- Team -------------------------------------------------------------------
export async function teamPage({ app }) {
  setTitle('Team');
  const content = await appShell(app, '/app/team', 'Team');
  if (!content) return;
  const draw = async () => {
    const { members, invites } = await api('GET', '/api/team');
    const admin = isAdmin();
    mount(content, html`<div class="grid-2-1">
      <div class="card flush">
        <div class="card-head pad"><h3>${tr("Members ({0})", members.length)}</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>${tr("Name")}</th><th>${tr("Role")}</th><th>${tr("Open tickets")}</th><th>${tr("Joined")}</th>${admin ? html`<th></th>` : ''}</tr></thead>
          <tbody>${members.map((m) => html`<tr>
            <td><span class="avatar sm">${initials(m.name)}</span> <b>${m.name}</b>${m.id === session.user.id ? html` <span class="muted">${tr("(you)")}</span>` : ''}<div class="muted small">${m.email}</div></td>
            <td>${admin && m.role !== 'owner' && m.id !== session.user.id
              ? html`<select data-role="${m.id}"><option value="agent" ${m.role === 'agent' ? 'selected' : ''}>${tr("Agent")}</option><option value="admin" ${m.role === 'admin' ? 'selected' : ''}>${tr("Admin")}</option></select>`
              : html`<span class="tag">${cap(m.role)}</span>`}</td>
            <td><a href="/app/tickets?status=active&assignee=${m.id}">${m.openTickets}</a></td>
            <td class="muted">${fmtDate(m.createdAt)}</td>
            ${admin ? html`<td>${m.role !== 'owner' && m.id !== session.user.id ? html`<button class="btn btn-danger btn-sm" data-remove="${m.id}" data-name="${m.name}">${tr("Remove")}</button>` : ''}</td>` : ''}
          </tr>`)}</tbody></table></div>
        ${invites.length ? html`<div class="pad"><h4>${tr("Pending invitations")}</h4><ul class="link-list">
          ${invites.map((i) => html`<li class="row-between"><span>${i.email} <span class="tag">${cap(i.role)}</span> <span class="muted small">${tr("expires {0}", fmtDate(i.expiresAt))}</span></span>
            ${admin ? html`<button class="btn btn-ghost btn-sm" data-revoke="${i.id}">${tr("Revoke")}</button>` : ''}</li>`)}</ul></div>` : ''}
      </div>
      ${admin ? html`<form id="invite-form" class="card stack">
        <h3>${tr("Invite a teammate")}</h3>
        <div class="form-error" hidden></div>
        <label>${tr("Email")}<input name="email" type="email" required placeholder="teammate@company.com" /></label>
        <label>${tr("Role")}<select name="role"><option value="agent">${tr("Agent — handles tickets")}</option><option value="admin">${tr("Admin — also manages settings & team")}</option></select></label>
        <button type="submit" class="btn">${tr("Send invitation")}</button>
        <div id="invite-result"></div>
      </form>` : html`<div class="card"><p class="muted">${tr("Ask an admin to invite more teammates.")}</p></div>`}
    </div>`);

    $$('[data-role]', content).forEach((s) => s.addEventListener('change', async () => {
      try { await api('PATCH', `/api/team/${s.dataset.role}`, { role: s.value }); invalidateTeam(); toast('Role updated'); }
      catch (err) { toast(err.message, 'error'); }
    }));
    $$('[data-remove]', content).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(tr("Remove {0} from the workspace? Their open tickets will be unassigned.", b.dataset.name))) return;
      try { await api('DELETE', `/api/team/${b.dataset.remove}`); invalidateTeam(); toast('Member removed'); draw(); }
      catch (err) { toast(err.message, 'error'); }
    }));
    $$('[data-revoke]', content).forEach((b) => b.addEventListener('click', async () => {
      await api('DELETE', `/api/team/invites/${b.dataset.revoke}`); toast('Invitation revoked'); draw();
    }));
    const form = $('#invite-form');
    if (form) bindForm(form, async (d) => {
      const r = await api('POST', '/api/team/invites', d);
      await draw();
      toast(tr("Invitation sent to {0}", d.email));
      $('#invite-result').innerHTML = html`<p class="muted small">${tr("Invite link (also emailed):")}</p><div class="copy-row"><input readonly value="${r.inviteUrl}" /></div>`.s;
    });
  };
  await draw();
}

// ---- API keys ---------------------------------------------------------------
export async function apiPage({ app }) {
  setTitle('API');
  const content = await appShell(app, '/app/api', 'API');
  if (!content) return;
  const draw = async (newKey) => {
    const [{ keys }, billing] = await Promise.all([api('GET', '/api/api-keys'), api('GET', '/api/billing')]);
    const allowed = billing.usage.plan.api;
    const sample = newKey || 'dk_live_your_key';
    mount(content, html`<div class="stack">
      ${!allowed ? html`<div class="card upsell"><b>${tr("API access is available on Pro and Business plans.")}</b>
        <a class="btn btn-sm" href="/app/billing">${tr("Upgrade")}</a></div>` : ''}
      ${newKey ? html`<div class="card key-reveal"><h3>${tr("Your new API key")}</h3>
        <p class="muted small">${tr("Copy it now — for security we won't show it again.")}</p>
        <div class="copy-row"><input readonly value="${newKey}" id="new-key" /><button class="btn btn-sm" id="copy-key">${tr("Copy")}</button></div></div>` : ''}
      <div class="grid-2-1">
        <div class="card flush">
          <div class="card-head pad"><h3>${tr("API keys")}</h3></div>
          ${keys.length ? html`<div class="table-wrap"><table><thead><tr><th>${tr("Name")}</th><th>${tr("Key")}</th><th>${tr("Last used")}</th><th>${tr("Created")}</th><th></th></tr></thead>
            <tbody>${keys.map((k) => html`<tr><td><b>${k.name}</b></td><td><code>${k.prefix}…</code></td>
              <td class="muted">${k.lastUsedAt ? timeAgo(k.lastUsedAt) : tr('Never')}</td><td class="muted">${fmtDate(k.createdAt)}</td>
              <td><button class="btn btn-danger btn-sm" data-del="${k.id}">${tr("Revoke")}</button></td></tr>`)}</tbody></table></div>`
            : html`<p class="pad muted">${tr("No API keys yet.")}</p>`}
        </div>
        <form id="key-form" class="card stack">
          <h3>${tr("Create a key")}</h3>
          <div class="form-error" hidden></div>
          <label>${tr("Name")}<input name="name" required maxlength="60" placeholder="${tr("e.g. Website contact form")}" ${allowed ? '' : 'disabled'} /></label>
          <button type="submit" class="btn" ${allowed ? '' : 'disabled'}>${tr("Create key")}</button>
        </form>
      </div>
      <div class="card">
        <h3>${tr("Quick start")}</h3>
        <p class="muted small">${tr("Create tickets from your own product, contact forms or automations.")}</p>
        <pre><code>${`curl -X POST ${location.origin}/api/v1/tickets \\
  -H "Authorization: Bearer ${sample}" \\
  -H "Content-Type: application/json" \\
  -d '{"email":"customer@example.com","subject":"Order not delivered","description":"Order #123 has not arrived.","priority":"high"}'`}</code></pre>
        <table class="endpoints"><tbody>
          <tr><td><code>GET</code></td><td><code>/api/v1/tickets?status=open&amp;priority=urgent&amp;q=…</code></td><td>${tr("List & filter tickets")}</td></tr>
          <tr><td><code>POST</code></td><td><code>/api/v1/tickets</code></td><td>${tr("Create a ticket (email, subject, description, name?, category?, priority?)")}</td></tr>
          <tr><td><code>GET</code></td><td><code>/api/v1/tickets/:number</code></td><td>${tr("Ticket with public conversation")}</td></tr>
          <tr><td><code>PATCH</code></td><td><code>/api/v1/tickets/:number</code></td><td>${tr("Update status / priority")}</td></tr>
        </tbody></table>
      </div>
    </div>`);
    $('#copy-key')?.addEventListener('click', async () => { await navigator.clipboard?.writeText(newKey); toast('Key copied'); });
    $$('[data-del]', content).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(tr('Revoke this key? Integrations using it will stop working immediately.'))) return;
      await api('DELETE', `/api/api-keys/${b.dataset.del}`); toast('Key revoked'); draw();
    }));
    bindForm($('#key-form'), async (d) => {
      const { key } = await api('POST', '/api/api-keys', d);
      draw(key);
    });
  };
  await draw();
}

// ---- Billing ----------------------------------------------------------------
export async function billingPage({ app }) {
  setTitle('Billing');
  const content = await appShell(app, '/app/billing', 'Billing');
  if (!content) return;
  const draw = (b) => {
    const u = b.usage;
    const owner = session.user.role === 'owner';
    const pct = (n, max) => (max ? Math.min(100, Math.round((n / max) * 100)) : 0);
    mount(content, html`<div class="stack">
      <div class="card">
        <h3>${tr("Current usage — {0} plan", tr(u.plan.name))}</h3>
        <div class="usage">
          <div><span>${tr("Agents")}</span><b>${u.agents}${u.plan.agents ? ` / ${u.plan.agents}` : ''}</b>
            ${u.plan.agents ? html`<div class="meter"><i data-w="${pct(u.agents, u.plan.agents)}"></i></div>` : html`<small class="muted">${tr("Unlimited")}</small>`}</div>
          <div><span>${tr("Tickets this month")}</span><b>${u.ticketsThisMonth}${u.plan.ticketsPerMonth ? ` / ${u.plan.ticketsPerMonth}` : ''}</b>
            ${u.plan.ticketsPerMonth ? html`<div class="meter"><i data-w="${pct(u.ticketsThisMonth, u.plan.ticketsPerMonth)}"></i></div>` : html`<small class="muted">${tr("Unlimited")}</small>`}</div>
        </div>
      </div>
      <div class="grid-3 pricing">${b.plans.map((p) => html`
        <div class="price-card ${p.id === b.currentPlan ? 'current' : ''}">
          ${p.id === b.currentPlan ? html`<span class="ribbon">${tr("Current plan")}</span>` : ''}
          <h3>${tr(p.name)}</h3><p class="price">$${p.price}<span>${tr("/month")}</span></p>
          <ul>${p.features.map((f) => html`<li>${tr(f)}</li>`)}</ul>
          ${p.id === b.currentPlan ? html`<button class="btn btn-ghost btn-block" disabled>${tr("Current plan")}</button>`
            : html`<button class="btn btn-block" data-plan="${p.id}" ${owner ? '' : 'disabled'}>${tr(p.price > (b.plans.find((x) => x.id === b.currentPlan)?.price ?? 0) ? "Upgrade to {0}" : "Switch to {0}", tr(p.name))}</button>`}
        </div>`)}</div>
      <p class="muted small center">${tr(owner ? 'Billing is simulated in this build — plan changes apply instantly with no charge. Connect Stripe Checkout in production.' : 'Only the workspace owner can change plans.')}</p>
    </div>`);
    $$('.meter i', content).forEach((i) => i.style.setProperty('width', `${i.dataset.w}%`));
    $$('[data-plan]', content).forEach((btn) => btn.addEventListener('click', async () => {
      try {
        const r = await api('POST', '/api/billing/plan', { plan: btn.dataset.plan });
        await refreshSession();
        toast(tr("You're now on the {0} plan", cap(r.currentPlan)));
        billingPage({ app });
      } catch (err) { toast(err.message, 'error'); }
    }));
  };
  draw(await api('GET', '/api/billing'));
}

// ---- Email log --------------------------------------------------------------
export async function emailsPage({ app }) {
  setTitle('Email log');
  const content = await appShell(app, '/app/emails', 'Email log');
  if (!content) return;
  const { emails } = await api('GET', '/api/emails');
  mount(content, html`<div class="card flush">
    <p class="pad muted small">${tr("Every notification Deskora sends on behalf of your workspace (confirmations, replies, invites). In development, emails are also printed to the server console.")}</p>
    ${emails.length ? html`<ul class="email-list">${emails.map((e) => html`<li><details>
      <summary><span><b>${e.subject}</b><span class="muted small"> → ${e.to}</span></span><time class="muted small">${timeAgo(e.createdAt)}</time></summary>
      <pre class="email-body">${e.body}</pre></details></li>`)}</ul>` : html`<p class="pad muted">${tr("No emails sent yet.")}</p>`}
  </div>`);
}

// Silence unused import lint in some editors.
void escape;
