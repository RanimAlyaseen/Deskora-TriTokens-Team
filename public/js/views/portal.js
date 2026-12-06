import { categoryLabel, tr } from '../i18n.js';
import {
  html, mount, $, api, bindForm, navigate, onLeave, toast, applyBrand, setTitle, statusBadge, timeAgo, fmtDate, text,
} from '../lib.js';

const storeKey = (slug) => `deskora:tickets:${slug}`;
const remembered = (slug) => {
  try { return JSON.parse(localStorage.getItem(storeKey(slug)) || '[]'); } catch { return []; }
};
function remember(slug, t) {
  const list = remembered(slug).filter((x) => x.token !== t.token);
  list.unshift({ number: t.number, subject: t.subject, token: t.token, createdAt: t.createdAt });
  localStorage.setItem(storeKey(slug), JSON.stringify(list.slice(0, 10)));
}

function portalShell(org, body) {
  return html`<div class="portal" id="portal">
    <header class="portal-header">
      <div class="container portal-header-inner">
        <a href="/portal/${org.slug}" class="portal-brand"><span class="portal-mark">${org.name[0]}</span>${org.name} <span class="muted">${tr("Support")}</span></a>
      </div>
    </header>
    <main class="container portal-main">${body}</main>
    <footer class="portal-footer">${tr("Powered by")} <a href="/">Deskora</a></footer>
  </div>`;
}

function renderPortalError(app, err) {
  mount(app, html`<div class="center-page"><div class="card narrow center">
    <h2>${tr(err.status === 404 ? 'Not found' : 'Something went wrong')}</h2>
    <p class="muted">${err.message}</p><a href="/" class="btn btn-ghost">${tr("Go to Deskora")}</a></div></div>`);
}

/** Customer-facing: submit a new support ticket. */
export async function portalHome({ app, params }) {
  let org;
  try {
    org = await api('GET', `/api/portal/${encodeURIComponent(params.slug)}`);
  } catch (err) {
    return renderPortalError(app, err);
  }
  setTitle(tr('{0} Support', org.name));
  const mine = remembered(org.slug);

  mount(app, portalShell(org, html`
    <section class="portal-hero">
      <h1>${org.welcomeMessage === "How can we help you today?" ? tr(org.welcomeMessage) : org.welcomeMessage}</h1>
      <p class="muted">${tr("Submit a request and our team will get back to you by email.")}</p>
    </section>
    <div class="portal-grid">
      <form id="ticket-form" class="card stack" novalidate>
        <h2>${tr("Submit a request")}</h2>
        <div class="form-error" hidden></div>
        <div class="row-2">
          <label>${tr("Your email")} <span class="req">*</span>
            <input name="email" type="email" required autocomplete="email" placeholder="you@example.com" /></label>
          <label>${tr("Your name")}
            <input name="name" maxlength="80" autocomplete="name" placeholder="${tr("Optional")}" /></label>
        </div>
        ${org.categories.length
          ? html`<label>${tr("What is this about?")}
              <select name="category"><option value="">${tr("Choose a topic…")}</option>
                ${org.categories.map((c) => html`<option value="${c}">${categoryLabel(c)}</option>`)}</select></label>`
          : ''}
        <label>${tr("Subject")} <span class="req">*</span>
          <input name="subject" required minlength="3" maxlength="150" placeholder="${tr("Briefly summarize your issue")}" /></label>
        <label>${tr("Description")} <span class="req">*</span>
          <textarea name="description" required minlength="10" maxlength="10000" rows="7"
            placeholder="${tr("Please include as much detail as possible: what happened, what you expected, and any steps to reproduce.")}"></textarea></label>
        <label class="hp" aria-hidden="true">${tr("Website")}<input name="website" tabindex="-1" autocomplete="off" /></label>
        <button type="submit" class="btn btn-brand btn-lg">${tr("Submit request")}</button>
        <p class="muted small">${tr("You'll receive a confirmation email with a link to follow your ticket.")}</p>
      </form>
      <aside class="stack">
        <div class="card">
          <h3>${tr("Your recent requests")}</h3>
          ${mine.length
            ? html`<ul class="link-list">${mine.map((t) => html`<li><a href="/portal/${org.slug}/t/${t.token}">
                <b>#${t.number}</b> ${t.subject}<span class="muted small">${timeAgo(t.createdAt)}</span></a></li>`)}</ul>`
            : html`<p class="muted small">${tr("Requests you submit from this browser will appear here.")}</p>`}
        </div>
        <div class="card tips">
          <h3>${tr("Tips for a faster answer")}</h3>
          <ul><li>${tr("Use the email linked to your account")}</li><li>${tr("Include error messages or screenshots links")}</li><li>${tr("One issue per request")}</li></ul>
        </div>
      </aside>
    </div>`));
  applyBrand($('#portal'), org.brandColor);

  bindForm($('#ticket-form'), async (data) => {
    const { ticket } = await api('POST', `/api/portal/${org.slug}/tickets`, data);
    remember(org.slug, ticket);
    navigate(`/portal/${org.slug}/t/${ticket.token}?new=1`);
  });
}

function messageItem(m, customerName) {
  const automatic = m.authorType === 'system';
  const who = automatic ? tr('Automatic reply') : m.authorType === 'customer' ? customerName || tr('You') : m.authorName;
  return html`<li class="msg msg-${m.authorType === 'customer' ? 'mine' : 'theirs'}">
    <div class="msg-meta"><b>${who}</b><time title="${fmtDate(m.createdAt)}">${timeAgo(m.createdAt)}</time></div>
    ${text(automatic ? tr(m.body) : m.body)}
  </li>`;
}

function ratingBlock(t) {
  if (!['resolved', 'closed'].includes(t.status)) return '';
  if (t.rating) {
    return html`<div class="card rating-done"><h3>${tr("Thanks for your feedback!")}</h3>
      <p class="stars-static">${'★'.repeat(t.rating)}${'☆'.repeat(5 - t.rating)}</p></div>`;
  }
  return html`<form id="rating-form" class="card stack">
    <h3>${tr("How did we do?")}</h3>
    <p class="muted small">${tr("Rate the help you received on this request.")}</p>
    <div class="stars" role="radiogroup" aria-label="${tr("Rating")}">
      ${[5, 4, 3, 2, 1].map((n) => html`<input type="radio" id="star${n}" name="rating" value="${n}" /><label for="star${n}" title="${tr("{0} stars", n)}">★</label>`)}
    </div>
    <textarea name="comment" rows="2" maxlength="2000" placeholder="${tr("Anything you'd like to add? (optional)")}"></textarea>
    <button type="submit" class="btn btn-brand">${tr("Send rating")}</button>
  </form>`;
}

/** Customer-facing: ticket confirmation + conversation view (accessed via private link). */
export async function portalTicket({ app, params, query }) {
  const path = `/api/portal/${encodeURIComponent(params.slug)}/tickets/${encodeURIComponent(params.token)}`;
  let data;
  try {
    data = await api('GET', path);
  } catch (err) {
    return renderPortalError(app, err);
  }
  const { org } = data;
  const isNew = query.get('new') === '1';
  setTitle(tr('Request #{0}', data.ticket.number));
  remember(org.slug, { ...data.ticket, token: params.token });

  const draw = () => {
    const t = data.ticket;
    const draft = $('#reply-form textarea')?.value || '';
    mount(app, portalShell(org, html`
      ${isNew ? html`<div class="confirm-banner">
          <div class="confirm-icon">✓</div>
          <div><h2>${tr("Your request has been received")}</h2>
            <p>${tr("Your ticket number is")} <b class="ticket-no">#${t.number}</b>${tr(". We've sent a confirmation to")} <b>${t.email}</b>${tr(". Bookmark this page to check on your request and reply to our team.")}</p>
            <button type="button" class="btn btn-sm btn-ghost" id="copy-link">${tr("Copy ticket link")}</button></div>
        </div>` : ''}
      <div class="portal-grid">
        <div class="stack">
          <div class="card">
            <div class="ticket-head">
              <span class="muted">${tr("Request #{0}", t.number)}</span>${statusBadge(t.status)}
            </div>
            <h1 class="ticket-subject">${t.subject}</h1>
            <p class="muted small">${tr("Submitted {0}", fmtDate(t.createdAt))}${t.category ? html` · ${categoryLabel(t.category)}` : ''}</p>
            <div class="original">${text(t.description)}</div>
          </div>
          <div class="card">
            <h3>${tr("Conversation")}</h3>
            ${data.messages.length
              ? html`<ul class="thread">${data.messages.map((m) => messageItem(m, t.name))}</ul>`
              : html`<p class="muted">${tr("No replies yet — our team will respond soon. You'll get an email when they do.")}</p>`}
            ${t.status === 'closed'
              ? html`<p class="muted small">${tr("This request is closed.")} <a href="/portal/${org.slug}">${tr("Submit a new request")}</a> ${tr("if you need more help.")}</p>`
              : html`
                  ${t.status === 'resolved' ? html`<div class="resolved-banner">
                    <div>
                      <strong>${tr("This request is marked as resolved.")}</strong>
                      <p class="muted small">${tr("Still need help? Reopen this ticket or send a reply below to continue.")}</p>
                    </div>
                    <button type="button" class="btn btn-sm btn-ghost" id="reopen-btn">${tr("Reopen ticket")}</button>
                  </div>` : ''}
                  <form id="reply-form" class="stack reply-form">
                    <textarea name="body" rows="3" required maxlength="10000" placeholder="${tr(t.status === 'resolved' ? "Explain why you're reopening or add more details…" : 'Add a reply…')}"></textarea>
                    <div class="row-end"><button type="submit" class="btn btn-brand">${tr(t.status === 'resolved' ? 'Reply & reopen' : 'Send reply')}</button></div>
                  </form>`}
          </div>
        </div>
        <aside class="stack">
          ${ratingBlock(t)}
          <div class="card">
            <h3>${tr("Details")}</h3>
            <dl class="props">
              <dt>${tr("Status")}</dt><dd>${statusBadge(t.status)}</dd>
              <dt>${tr("Requester")}</dt><dd>${t.email}</dd>
              <dt>${tr("Last update")}</dt><dd>${timeAgo(t.updatedAt)}</dd>
            </dl>
          </div>
          <a class="btn btn-ghost btn-block" href="/portal/${org.slug}">${tr("Submit another request")}</a>
        </aside>
      </div>`));
    applyBrand($('#portal'), org.brandColor);
    if (draft && $('#reply-form textarea')) $('#reply-form textarea').value = draft;

    $('#copy-link')?.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(location.origin + location.pathname);
      toast('Link copied');
    });
    const reopenBtn = $('#reopen-btn');
    if (reopenBtn) reopenBtn.addEventListener('click', async () => {
      reopenBtn.disabled = true;
      try {
        data = await api('POST', `${path}/reopen`, {});
        draw();
        toast('Ticket reopened');
      } catch (err) {
        reopenBtn.disabled = false;
        toast(err.message, 'err');
      }
    });
    const reply = $('#reply-form');
    if (reply) bindForm(reply, async ({ body }) => {
      const wasResolved = data.ticket.status === 'resolved';
      data = await api('POST', `${path}/messages`, { body });
      reply.reset();
      draw();
      toast(wasResolved ? 'Reply sent — ticket reopened' : 'Reply sent');
    });
    const rating = $('#rating-form');
    if (rating) bindForm(rating, async (d) => {
      if (!d.rating) throw new Error('Please choose a star rating');
      await api('POST', `${path}/rating`, { rating: Number(d.rating), comment: d.comment });
      data = await api('GET', path);
      draw();
    });
  };
  draw();

  // Poll for agent replies while the page is open.
  const timer = setInterval(async () => {
    if (document.hidden || document.activeElement?.tagName === 'TEXTAREA') return;
    try {
      const fresh = await api('GET', path);
      if (fresh.messages.length !== data.messages.length || fresh.ticket.status !== data.ticket.status) {
        data = fresh;
        draw();
      }
    } catch { /* ignore transient errors */ }
  }, 10000);
  onLeave(() => clearInterval(timer));
}
