import { activityText, categoryLabel, tr } from '../i18n.js';
import {
  html, mount, $, $$, api, navigate, onLeave, toast, bindForm, session, setTitle,
  statusBadge, priorityBadge, timeAgo, fmtDate, fmtMinutes, cap, initials, text,
} from '../lib.js';
import { appShell } from './shell.js';
import { showDueFollowUps, showReminderForm } from './follow-ups.js';

const STATUSES = ['open', 'pending', 'resolved', 'closed'];
const PRIORITIES = ['urgent', 'high', 'normal', 'low'];

let teamCache = null;
async function getTeam() {
  if (!teamCache) teamCache = (await api('GET', '/api/team')).members;
  return teamCache;
}
export const invalidateTeam = () => { teamCache = null; };

// ---- Overview ---------------------------------------------------------------
export async function overviewPage({ app, query }) {
  setTitle('Overview');
  const content = await appShell(app, '/app', 'Overview');
  if (!content) return;
  const [stats, recent] = await Promise.all([
    api('GET', '/api/stats'),
    api('GET', '/api/tickets?status=active&sort=priority&pageSize=6'),
  ]);
  const portalUrl = `${location.origin}/portal/${session.org.slug}`;
  const max = Math.max(1, ...stats.daily.map((d) => Math.max(d.created, d.resolved)));
  const activeTotal = stats.byStatus.open + stats.byStatus.pending;

  mount(content, html`
    ${query.get('welcome') || activeTotal + stats.byStatus.resolved + stats.byStatus.closed === 0 ? html`
      <div class="welcome card">
        <h2>${tr("?? Your help desk is live")}</h2>
        <p>${tr("Share your customer portal so people can submit tickets with their email, subject and description:")}</p>
        <div class="copy-row"><input readonly value="${portalUrl}" id="portal-url" /><button class="btn" id="copy-portal">${tr("Copy")}</button>
          <a class="btn btn-ghost" href="/portal/${session.org.slug}" target="_blank" rel="noopener">${tr("Open portal")}</a></div>
        <p class="muted small">${tr("Next:")} <a href="/app/settings">${tr("brand your portal")}</a> � <a href="/app/team">${tr("invite teammates")}</a></p>
      </div>` : ''}
    <section class="card" id="due-follow-ups"><h3>${tr('Follow-ups due')}</h3><div></div></section>
    <div class="stat-grid">
      <a class="stat" href="/app/tickets?status=open"><span>${tr("Open")}</span><b>${stats.byStatus.open}</b></a>
      <a class="stat" href="/app/tickets?status=pending"><span>${tr("Pending customer")}</span><b>${stats.byStatus.pending}</b></a>
      <a class="stat" href="/app/tickets?status=active&assignee=unassigned"><span>${tr("Unassigned")}</span><b>${stats.unassigned}</b></a>
      <a class="stat" href="/app/tickets?status=active&assignee=me"><span>${tr("Assigned to me")}</span><b>${stats.mine}</b></a>
      <div class="stat"><span>${tr("Avg. first response (7d)")}</span><b>${fmtMinutes(stats.avgFirstResponseMinutes)}</b></div>
      <div class="stat"><span>${tr("Customer satisfaction")}</span><b>${stats.csat.average ? `${stats.csat.average} ?` : '-'}</b><small>${tr("{0} ratings", stats.csat.count)}</small></div>
    </div>
    <div class="grid-2-1">
      <div class="card">
        <div class="card-head"><h3>${tr("Last 14 days")}</h3>
          <div class="legend"><span class="lg-created">${tr("Created")}</span><span class="lg-resolved">${tr("Resolved")}</span></div></div>
        <div class="chart">
          ${stats.daily.map((d) => html`<div class="chart-col" title="${tr("{0}: {1} created, {2} resolved", d.date, d.created, d.resolved)}">
            <div class="bars"><i class="bar created" data-h="${(d.created / max) * 100}"></i><i class="bar resolved" data-h="${(d.resolved / max) * 100}"></i></div>
            <span>${new Date(d.date + 'T12:00:00Z').getUTCDate()}</span></div>`)}
        </div>
        <p class="muted small">${tr("{0} new and {1} resolved in the last 7 days.", stats.newThisWeek, stats.resolvedThisWeek)}</p>
      </div>
      <div class="card">
        <h3>${tr("Active by priority")}</h3>
        <ul class="prio-list">
          ${PRIORITIES.map((p) => html`<li><a href="/app/tickets?status=active&priority=${p}">${priorityBadge(p)}<b>${stats.byPriority[p]}</b></a></li>`)}
        </ul>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3>${tr("Needs attention")}</h3><a href="/app/tickets?status=active&sort=priority">${tr("View queue ")}</a></div>
      ${recent.tickets.length ? ticketTable(recent.tickets, { compact: true }) : html`<p class="muted">${tr("Inbox zero. Nice work! ??")}</p>`}
    </div>`);
  $$('.bar', content).forEach((b) => b.style.setProperty('height', `${Math.max(Number(b.dataset.h), 2)}%`));
  $('#copy-portal')?.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(portalUrl);
    toast('Portal link copied');
  });
  bindRowLinks(content);
  showDueFollowUps($('#due-follow-ups > div', content));
}

function ticketTable(tickets, { compact = false } = {}) {
  return html`<div class="table-wrap"><table class="tickets">
    <thead><tr><th>#</th><th>${tr("Subject")}</th>${compact ? '' : html`<th>${tr("Requester")}</th>`}<th>${tr("Status")}</th><th>${tr("Priority")}</th><th>${tr("Assignee")}</th><th>${tr("Updated")}</th></tr></thead>
    <tbody>${tickets.map((t) => html`<tr data-href="/app/tickets/${t.number}" tabindex="0">
      <td class="num">#${t.number}</td>
      <td class="subj"><a href="/app/tickets/${t.number}">${t.subject}</a>
        ${t.category ? html`<span class="tag">${categoryLabel(t.category)}</span>` : ''}
        ${compact ? html`<div class="muted small">${t.name || t.email}</div>` : ''}</td>
      ${compact ? '' : html`<td><div>${t.name || '-'}</div><div class="muted small">${t.email}</div></td>`}
      <td>${statusBadge(t.status)}</td>
      <td>${priorityBadge(t.priority)}</td>
      <td>${t.assignee ? html`<span class="avatar sm" title="${t.assignee.name}">${initials(t.assignee.name)}</span> ${t.assignee.name}` : html`<span class="muted">${tr("Unassigned")}</span>`}</td>
      <td class="muted nowrap" title="${fmtDate(t.updatedAt)}">${timeAgo(t.updatedAt)}</td>
    </tr>`)}</tbody></table></div>`;
}

function bindRowLinks(root) {
  $$('tr[data-href]', root).forEach((tr) => {
    tr.addEventListener('click', (e) => { if (!e.target.closest('a')) navigate(tr.dataset.href); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') navigate(tr.dataset.href); });
  });
}

// ---- Ticket queue -----------------------------------------------------------
export async function ticketsPage({ app, query }) {
  setTitle('Tickets');
  const content = await appShell(app, '/app/tickets', 'Tickets');
  if (!content) return;
  $('#topbar-actions').innerHTML = `<button class="btn btn-sm" id="new-ticket">${tr("+ New ticket")}</button>`;
  $('#new-ticket').addEventListener('click', () => newTicketDialog());

  const f = {
    status: query.get('status') ?? 'active',
    priority: query.get('priority') || '',
    assignee: query.get('assignee') || '',
    category: query.get('category') || '',
    sort: query.get('sort') || 'updated',
    q: query.get('q') || '',
    page: Number(query.get('page')) || 1,
  };
  const params = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v !== null));
  const [data, team] = await Promise.all([api('GET', `/api/tickets?${params}`), getTeam()]);
  const c = data.counts;
  const tabs = [
    ['active', 'Active', c.open + c.pending], ['open', 'Open', c.open], ['pending', 'Pending', c.pending],
    ['resolved', 'Resolved', c.resolved], ['closed', 'Closed', c.closed], ['', 'All', c.open + c.pending + c.resolved + c.closed],
  ];
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const link = (over) => {
    const p = new URLSearchParams(Object.entries({ ...f, page: 1, ...over }).filter(([, v]) => v !== '' && v !== null && v !== 1));
    if (!p.has('status')) p.set('status', '');
    return `/app/tickets?${p}`;
  };

  mount(content, html`
    <div class="tabs">${tabs.map(([v, label, n]) => html`<a href="${link({ status: v })}" class="${f.status === v ? 'active' : ''}">${tr(label)}<span class="count">${n}</span></a>`)}</div>
    <form class="filters" id="filters">
      <input type="search" name="q" value="${f.q}" placeholder="${tr("Search subject, email or #number.")}" />
      <select name="priority"><option value="">${tr("Any priority")}</option>
        ${PRIORITIES.map((p) => html`<option value="${p}" ${f.priority === p ? 'selected' : ''}>${cap(p)}</option>`)}</select>
      <select name="assignee"><option value="">${tr("Anyone")}</option>
        <option value="me" ${f.assignee === 'me' ? 'selected' : ''}>${tr("Assigned to me")}</option>
        <option value="unassigned" ${f.assignee === 'unassigned' ? 'selected' : ''}>${tr("Unassigned")}</option>
        ${team.map((m) => html`<option value="${m.id}" ${f.assignee === String(m.id) ? 'selected' : ''}>${m.name}</option>`)}</select>
      <select name="category"><option value="">${tr("Any category")}</option>
        ${session.org.categories.map((cat) => html`<option value="${cat}" ${f.category === cat ? 'selected' : ''}>${categoryLabel(cat)}</option>`)}</select>
      <select name="sort">
        ${[['updated', 'Recently updated'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['priority', 'Priority']].map(([v, l]) =>
          html`<option value="${v}" ${f.sort === v ? 'selected' : ''}>${tr(l)}</option>`)}</select>
    </form>
    <div class="card flush">
      ${data.tickets.length ? ticketTable(data.tickets) : html`<div class="empty"><p>${tr("No tickets match these filters.")}</p>
        ${f.q || f.priority || f.assignee || f.category ? html`<a href="/app/tickets?status=${f.status}" class="btn btn-ghost btn-sm">${tr("Clear filters")}</a>` : ''}</div>`}
    </div>
    ${pages > 1 ? html`<div class="pager">
      ${f.page > 1 ? html`<a class="btn btn-ghost btn-sm" href="${link({ page: f.page - 1 })}">${tr(" Prev")}</a>` : ''}
      <span class="muted">${tr("Page {0} of {1} � {2} tickets", f.page, pages, data.total)}</span>
      ${f.page < pages ? html`<a class="btn btn-ghost btn-sm" href="${link({ page: f.page + 1 })}">${tr("Next ")}</a>` : ''}
    </div>` : html`<p class="muted small center">${tr(data.total === 1 ? "{0} ticket" : "{0} tickets", data.total)}</p>`}`);

  bindRowLinks(content);
  const form = $('#filters');
  const apply = () => {
    const d = Object.fromEntries(new FormData(form));
    navigate(link({ ...d, q: d.q.trim() }), { replace: true });
  };
  $$('select', form).forEach((s) => s.addEventListener('change', apply));
  let t;
  form.elements.q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(apply, 400); });
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  if (f.q) { const q = form.elements.q; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  onLeave(() => clearTimeout(t));
}

function newTicketDialog() {
  const dlg = document.createElement('dialog');
  dlg.className = 'modal';
  dlg.innerHTML = html`<form method="dialog" id="new-ticket-form" class="stack" novalidate>
    <h2>${tr("New ticket")}</h2>
    <p class="muted small">${tr("Log a request on behalf of a customer (e.g. from a phone call). They'll get a confirmation email.")}</p>
    <div class="form-error" hidden></div>
    <div class="row-2"><label>${tr("Customer email")}<input name="email" type="email" required /></label>
      <label>${tr("Customer name")}<input name="name" maxlength="80" /></label></div>
    <label>${tr("Subject")}<input name="subject" required maxlength="150" /></label>
    <div class="row-2">
      <label>${tr("Category")}<select name="category"><option value="">${tr("None")}</option>${session.org.categories.map((c) => html`<option value="${c}">${categoryLabel(c)}</option>`)}</select></label>
      <label>${tr("Priority")}<select name="priority">${PRIORITIES.map((p) => html`<option value="${p}" ${p === 'normal' ? 'selected' : ''}>${cap(p)}</option>`)}</select></label>
    </div>
    <label>${tr("Description")}<textarea name="description" rows="5" required maxlength="10000"></textarea></label>
    <div class="row-end"><button type="button" class="btn btn-ghost" value="cancel" id="cancel">${tr("Cancel")}</button><button type="submit" class="btn">${tr("Create ticket")}</button></div>
  </form>`.s;
  document.body.appendChild(dlg);
  dlg.showModal();
  dlg.addEventListener('close', () => dlg.remove());
  $('#cancel', dlg).addEventListener('click', () => dlg.close());
  bindForm($('#new-ticket-form', dlg), async (data) => {
    const r = await api('POST', '/api/tickets', data);
    dlg.close();
    toast(tr('Ticket #{0} created', r.ticket.number));
    navigate(`/app/tickets/${r.ticket.number}`);
  });
}

// ---- Ticket detail ----------------------------------------------------------
function threadItem(m, t) {
  const automatic = m.authorType === 'system';
  if (automatic && m.internal) {
    return html`<li class="event"><span>${activityText(m.body)}</span><time title="${fmtDate(m.createdAt)}">${timeAgo(m.createdAt)}</time></li>`;
  }
  const isCustomer = m.authorType === 'customer';
  const name = automatic ? tr('Automatic reply') : isCustomer ? t.name || t.email : m.authorName;
  return html`<li class="msg ${isCustomer ? 'msg-theirs' : 'msg-mine'} ${m.internal ? 'msg-internal' : ''}">
    <div class="msg-meta"><span class="avatar sm">${initials(name)}</span><b>${name}</b>
      ${m.internal ? html`<span class="tag tag-note">${tr("Internal note")}</span>` : ''}
      <time title="${fmtDate(m.createdAt)}">${timeAgo(m.createdAt)}</time></div>
    ${text(automatic ? tr(m.body) : m.body)}
  </li>`;
}

export async function ticketPage({ app, params }) {
  const content = await appShell(app, '/app/tickets', tr('Ticket #{0}', params.number));
  if (!content) return;
  let data;
  try {
    data = await api('GET', `/api/tickets/${encodeURIComponent(params.number)}`);
  } catch (err) {
    return mount(content, html`<div class="card center"><h2>${tr("Ticket not found")}</h2><p class="muted">${err.message}</p><a class="btn" href="/app/tickets">${tr("Back to tickets")}</a></div>`);
  }
  const team = await getTeam();
  let mode = 'reply';
  let sentimentState = { status: 'loading', sentiment: null, reason: '', error: '' };
  let sentimentKey = '';
  let translationState = { status: 'idle', detectedLanguage: '', translatedText: '', error: '' };
  let summaryState = { status: 'idle', summary: '', nextStep: '', error: '' };

  const renderSummary = () => {
    const slot = $('#summary-slot', content);
    if (!slot) return;
    if (summaryState.status === 'idle') slot.innerHTML = '';
    else if (summaryState.status === 'loading') mount(slot, html`<p class="muted small">${tr('Summarizing.')}</p>`);
    else if (summaryState.status === 'ready') mount(slot, html`<div class="translate-box">
      <strong>${tr('Summary')}</strong><p>${summaryState.summary}</p>
      <strong>${tr('Suggested next step')}</strong><p>${summaryState.nextStep}</p>
    </div>`);
    else mount(slot, html`<p class="muted small">${tr('Summary unavailable. Read the ticket and try again.')}</p>`);
  };

  const renderTranslation = () => {
    const slot = $('#translate-slot', content);
    if (!slot) return;
    if (translationState.status === 'idle') {
      slot.innerHTML = '';
    } else if (translationState.status === 'loading') {
      mount(slot, html`<span class="badge sentiment-fallback">${tr("Translating.")}</span>`);
    } else if (translationState.status === 'ready') {
      mount(slot, html`<div class="translate-box">
        <div class="translate-meta"><span class="badge sentiment-neutral">${tr("Detected: {0}", translationState.detectedLanguage)}</span></div>
        ${text(translationState.translatedText)}
      </div>`);
    } else {
      mount(slot, html`<span class="badge sentiment-fallback">${tr(translationState.error)}</span>`);
    }
  };

  const renderSentiment = () => {
    const slot = $('#sentiment-slot', content);
    if (!slot) return;
    if (sentimentState.status === 'loading') {
      mount(slot, html`<span class="badge sentiment-fallback">${tr("Analyzing sentiment.")}</span>`);
    } else if (sentimentState.status === 'ready') {
      const cls = `sentiment-${sentimentState.sentiment.toLowerCase()}`;
      mount(slot, html`<span class="badge ${cls}">${tr(sentimentState.sentiment)}</span>
        <span class="muted small">${sentimentState.reason}</span>`);
    } else {
      mount(slot, html`<span class="badge sentiment-fallback">${tr(sentimentState.error)}</span>`);
    }
  };

  const loadSentiment = async () => {
    const key = `${data.ticket.number}:${data.messages.filter((m) => m.authorType === 'customer' && !m.internal).length}`;
    if (key === sentimentKey) return;
    sentimentKey = key;
    sentimentState = { status: 'loading', sentiment: null, reason: '', error: '' };
    renderSentiment();
    renderTranslation();
    try {
      const res = await api('POST', `/api/tickets/${data.ticket.number}/ai-sentiment`, {});
      if (sentimentKey !== key) return;
      sentimentState = { status: 'ready', sentiment: res.sentiment, reason: res.reason, error: '' };
    } catch (err) {
      if (sentimentKey !== key) return;
      sentimentState = {
        status: 'error',
        sentiment: null,
        reason: '',
        error: err.status === 504 ? 'Sentiment timed out' : 'Sentiment unavailable',
      };
    }
    renderSentiment();
    renderTranslation();
  };

  const draw = () => {
    const t = data.ticket;
    setTitle(`#${t.number} ${t.subject}`);
    const draft = $('#composer textarea')?.value || '';
    mount(content, html`
      <a href="/app/tickets" class="back">${tr(" All tickets")}</a>
      <div class="ticket-layout">
        <section class="stack">
          <div class="card">
            <div class="ticket-head">${statusBadge(t.status)} ${priorityBadge(t.priority)}
              ${t.category ? html`<span class="tag">${categoryLabel(t.category)}</span>` : ''}<span class="muted small">${tr("via {0}", tr(t.source))}</span></div>
            <h2 class="ticket-subject">${t.subject}</h2>
            <div class="row-end"><button type="button" id="ai-summary" class="btn btn-ghost btn-sm">${tr('Summarize ticket')}</button></div>
            <div id="summary-slot"></div>
            <div class="sentiment-box">
              <div id="sentiment-slot" class="sentiment-box"></div>
              <button type="button" id="translate-ticket" class="btn btn-ghost btn-sm">${tr("Translate to English")}</button>
            </div>
            <div id="translate-slot"></div>
            <div class="msg msg-theirs original-msg">
              <div class="msg-meta"><span class="avatar sm">${initials(t.name || t.email)}</span><b>${t.name || t.email}</b>
                <time title="${fmtDate(t.createdAt)}">${timeAgo(t.createdAt)}</time></div>
              ${text(t.description)}
            </div>
            <ul class="thread">${data.messages.map((m) => threadItem(m, t))}</ul>
          </div>
          <form id="composer" class="card composer ${mode === 'note' ? 'is-note' : ''}">
            <div class="composer-tabs">
              <button type="button" data-mode="reply" class="${mode === 'reply' ? 'active' : ''}">${tr("Reply to customer")}</button>
              <button type="button" data-mode="note" class="${mode === 'note' ? 'active' : ''}">${tr("Internal note")}</button>
            </div>
            <textarea name="body" rows="5" required maxlength="10000"
              placeholder="${mode === 'note' ? tr("Only your team can see internal notes.") : tr("Write your reply to {0}.", t.name || t.email)}"></textarea>
            <div class="composer-actions">
              <span class="muted small">${mode === 'note' ? tr("?? Not visible to the customer") : tr("? Emailed to {0}", t.email)}</span>
              <div class="row-end">
                ${mode === 'reply' ? html`<button type="button" id="ai-draft" class="btn btn-ghost">${tr("AI Draft")}</button>
                  <button type="button" id="ai-translate-reply" class="btn btn-ghost">${tr("Translate reply")}</button>
                  <select name="status" title="${tr("Set status after sending")}">
                  <option value="">${tr("Keep status ({0})", cap(t.status))}</option>
                  ${STATUSES.map((s) => html`<option value="${s}" ${s === 'pending' && t.status === 'open' ? 'selected' : ''}>${tr("Send & set {0}", cap(s))}</option>`)}
                </select>` : ''}
                <button type="submit" class="btn">${tr(mode === 'note' ? 'Add note' : 'Send reply')}</button>
              </div>
            </div>
          </form>
        </section>
        <aside class="stack">
          <section class="card" id="my-reminder"></section>
          <div class="card">
            <h3>${tr("Properties")}</h3>
            <form id="props" class="stack">
              <label>${tr("Status")}<select name="status">${STATUSES.map((s) => html`<option value="${s}" ${t.status === s ? 'selected' : ''}>${cap(s)}</option>`)}</select></label>
              <label>${tr("Priority")}<select name="priority">${PRIORITIES.map((p) => html`<option value="${p}" ${t.priority === p ? 'selected' : ''}>${cap(p)}</option>`)}</select></label>
              <label>${tr("Assignee")}<select name="assigneeId"><option value="">${tr("Unassigned")}</option>
                ${team.map((m) => html`<option value="${m.id}" ${t.assignee?.id === m.id ? 'selected' : ''}>${m.name}${m.id === session.user.id ? tr(' (me)') : ''}</option>`)}</select></label>
              <label>${tr("Category")}<select name="category"><option value="">${tr("None")}</option>
                ${[...new Set([...session.org.categories, ...(t.category ? [t.category] : [])])].map((c) => html`<option value="${c}" ${t.category === c ? 'selected' : ''}>${categoryLabel(c)}</option>`)}</select></label>
            </form>
            ${t.assignee?.id !== session.user.id ? html`<button class="btn btn-ghost btn-sm btn-block" id="take">${tr("Assign to me")}</button>` : ''}
          </div>
          <div class="card">
            <h3>${tr("Customer")}</h3>
            <p><b>${t.name || '-'}</b><br /><a href="mailto:${t.email}">${t.email}</a></p>
            ${data.customerHistory.length ? html`<h4>${tr("Other requests")}</h4><ul class="link-list">
              ${data.customerHistory.map((h) => html`<li><a href="/app/tickets/${h.number}"><b>#${h.number}</b> ${h.subject} ${statusBadge(h.status)}</a></li>`)}</ul>` : ''}
            <a class="small" href="${data.customerUrl}" target="_blank" rel="noopener">${tr("? View as customer")}</a>
          </div>
          <div class="card">
            <h3>${tr("Details")}</h3>
            <dl class="props">
              <dt>${tr("Created")}</dt><dd>${fmtDate(t.createdAt)}</dd>
              <dt>${tr("First response")}</dt><dd>${t.firstResponseAt ? fmtDate(t.firstResponseAt) : html`<span class="muted">${tr("Awaiting reply")}</span>`}</dd>
              <dt>${tr("Resolved")}</dt><dd>${fmtDate(t.resolvedAt)}</dd>
              <dt>${tr("Rating")}</dt><dd>${t.rating ? html`<span class="stars-static">${'?'.repeat(t.rating)}${'?'.repeat(5 - t.rating)}</span>` : '-'}</dd>
            </dl>
            ${t.ratingComment ? html`<blockquote>${t.ratingComment}</blockquote>` : ''}
          </div>
        </aside>
      </div>`);
    if (draft) $('#composer textarea').value = draft;
    renderSummary();
    $('#ai-summary', content).addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      summaryState = { status: 'loading', summary: '', nextStep: '', error: '' };
      renderSummary();
      try {
        const { summary, nextStep } = await api('POST', `/api/tickets/${t.number}/ai-summary`, {});
        summaryState = { status: 'ready', summary, nextStep, error: '' };
      } catch (err) {
        summaryState = { status: 'error', summary: '', nextStep: '', error: err.message };
      } finally {
        if (button.isConnected) button.disabled = false;
        renderSummary();
      }
    });
    const draftButton = $('#ai-draft', content);
    draftButton?.addEventListener('click', async () => {
      const editor = $('#composer textarea', content);
      const before = editor.value;
      draftButton.disabled = true;
      draftButton.textContent = tr('Drafting.');
      try {
        const { reply } = await api('POST', `/api/tickets/${t.number}/ai-draft`, {});
        if (!editor.isConnected) return;
        if (editor.value !== before || (before && before.length + 2 + reply.length > editor.maxLength)) {
          toast('Your reply was kept. Try AI Draft again when ready.');
          return;
        }
        editor.value = before ? `${before}\n\n${reply}` : reply;
        editor.focus();
      } catch (err) {
        if (editor.isConnected) toast(err.status === 504 ? 'AI Draft took too long. Try again or write your reply.'
          : 'AI Draft is unavailable. Try again later or write your reply.', 'error');
      } finally {
        draftButton.disabled = false;
        draftButton.textContent = tr('AI Draft');
      }
    });
    const translateTicketBtn = $('#translate-ticket', content);
    const runTicketTranslation = async () => {
      translationState = { ...translationState, status: 'loading', error: '' };
      renderTranslation();
      if (translateTicketBtn) translateTicketBtn.disabled = true;
      try {
        const res = await api('POST', `/api/tickets/${t.number}/ai-translate`, { direction: 'to-english' });
        translationState = { status: 'ready', detectedLanguage: res.detectedLanguage, translatedText: res.translatedText, error: '' };
        return res;
      } catch (err) {
        translationState = {
          ...translationState,
          status: 'error',
          error: err.status === 504 ? 'Translation timed out' : 'Translation unavailable',
        };
        throw err;
      } finally {
        if (translateTicketBtn?.isConnected) translateTicketBtn.disabled = false;
        renderTranslation();
      }
    };
    translateTicketBtn?.addEventListener('click', () => { runTicketTranslation().catch(() => {}); });

    const translateReplyBtn = $('#ai-translate-reply', content);
    translateReplyBtn?.addEventListener('click', async () => {
      const editor = $('#composer textarea', content);
      const before = editor.value;
      if (!before.trim()) {
        toast(tr('Write a message first'), 'error');
        editor.focus();
        return;
      }
      translateReplyBtn.disabled = true;
      translateReplyBtn.textContent = tr('Translating.');
      try {
        let targetLanguage = translationState.detectedLanguage;
        if (!targetLanguage) {
          const detected = await runTicketTranslation();
          targetLanguage = detected.detectedLanguage;
        }
        const { translatedText } = await api('POST', `/api/tickets/${t.number}/ai-translate`, {
          direction: 'to-customer',
          text: before,
          targetLanguage,
        });
        if (!editor.isConnected) return;
        if (editor.value !== before) {
          toast(tr('Your reply was kept. Try translating again when ready.'));
          return;
        }
        editor.value = translatedText;
        editor.focus();
      } catch (err) {
        if (editor.isConnected) {
          toast(err.status === 504 ? 'AI Translation took too long. Try again later.'
            : 'AI Translation is unavailable. Try again later.', 'error');
        }
      } finally {
        if (translateReplyBtn.isConnected) {
          translateReplyBtn.disabled = false;
          translateReplyBtn.textContent = tr('Translate reply');
        }
      }
    });
    showReminderForm($('#my-reminder', content), t.number, data.followUpAt, value => { data.followUpAt = value; });

    $$('.composer-tabs [data-mode]', content).forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; draw(); $('#composer textarea').focus(); }));
    bindForm($('#composer'), async (d) => {
      if (!d.body.trim()) throw new Error('Write a message first');
      data = await api('POST', `/api/tickets/${t.number}/messages`, { body: d.body, internal: mode === 'note', status: d.status || undefined });
      $('#composer textarea').value = '';
      draw();
      toast(mode === 'note' ? 'Note added' : 'Reply sent');
    });
    $$('#props select', content).forEach((s) => s.addEventListener('change', async () => {
      const v = s.value;
      const body = { [s.name]: s.name === 'assigneeId' ? (v ? Number(v) : null) : v || null };
      try {
        data = await api('PATCH', `/api/tickets/${t.number}`, body);
        draw();
        toast('Ticket updated');
      } catch (err) { toast(err.message, 'error'); }
    }));
    $('#take')?.addEventListener('click', async () => {
      data = await api('PATCH', `/api/tickets/${t.number}`, { assigneeId: session.user.id });
      draw();
      toast('Assigned to you');
    });
    renderSentiment();
    renderTranslation();
  };
  draw();
  loadSentiment();

  const timer = setInterval(async () => {
    if (document.hidden || $('#composer textarea')?.value || $('#my-reminder')?.contains(document.activeElement)) return;
    try {
      const fresh = await api('GET', `/api/tickets/${data.ticket.number}`);
      if (fresh.messages.length !== data.messages.length || fresh.ticket.updatedAt !== data.ticket.updatedAt) {
        data = fresh;
        draw();
        loadSentiment();
      }
    } catch { /* ignore */ }
  }, 15000);
  onLeave(() => clearInterval(timer));
}

