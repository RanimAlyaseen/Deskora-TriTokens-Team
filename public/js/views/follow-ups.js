import { $, api, bindForm, fmtDate, html, mount, onLeave, toast } from '../lib.js';
import { tr } from '../i18n.js';

function localInputValue(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function showReminderForm(container, number, dueAt, onChange) {
  const path = `/api/tickets/${number}/follow-up`;
  mount(container, html`<form class="stack" id="reminder-form">
    <h3>${tr('My follow-up reminder')}</h3>
    <div class="form-error" hidden></div>
    <label>${tr('Remind me at')}<input type="datetime-local" name="dueAt" required value="${localInputValue(dueAt)}"></label>
    <div class="row-end">
      ${dueAt ? html`<button type="button" class="btn btn-sm btn-ghost">${tr('Cancel reminder')}</button>` : ''}
      <button type="submit" class="btn btn-sm">${tr(dueAt ? 'Update reminder' : 'Set reminder')}</button>
    </div></form>`);
  const update = value => {
    onChange(value);
    showReminderForm(container, number, value, onChange);
  };
  bindForm($('form', container), async input => {
    const date = new Date(input.dueAt);
    if (!Number.isFinite(date.getTime())) throw new Error(tr('Choose a valid date and time.'));
    const result = await api('POST', path, { dueAt: date.toISOString() });
    update(result.dueAt);
    toast('Reminder saved');
  });
  const cancel = $('button[type=button]', container);
  if (cancel) cancel.onclick = async () => {
    try { await api('DELETE', path); update(null); toast('Reminder canceled'); }
    catch (err) { toast(err.message, 'error'); }
  };
}

export function showDueFollowUps(container) {
  let revision = 0;
  async function refresh() {
    const request = ++revision;
    try {
      const { reminders } = await api('GET', '/api/follow-ups/due');
      if (!container.isConnected || request !== revision) return;
      mount(container, reminders.length ? html`<ul class="link-list">${reminders.map(item => html`
        <li class="row-between"><a href="/app/tickets/${item.number}">#${item.number} · ${item.subject}</a>
          <time datetime="${item.dueAt}">${fmtDate(item.dueAt)}</time>
          <button type="button" class="btn btn-sm btn-ghost" data-complete="${item.number}">${tr('Mark complete')}</button></li>`)}
      </ul>` : html`<p class="muted">${tr('No follow-ups due.')}</p>`);
    } catch (err) {
      if (container.isConnected && request === revision) container.textContent = err.message;
    }
  }
  container.onclick = async event => {
    const button = event.target.closest('[data-complete]');
    if (!button) return;
    button.disabled = true;
    try { await api('DELETE', `/api/tickets/${button.dataset.complete}/follow-up`); await refresh(); }
    catch (err) { button.disabled = false; toast(err.message, 'error'); }
  };
  refresh();
  const timer = setInterval(() => { if (!document.hidden) refresh(); }, 15000);
  onLeave(() => clearInterval(timer));
}
