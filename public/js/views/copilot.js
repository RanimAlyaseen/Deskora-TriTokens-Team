import { tr } from '../i18n.js';
import { $, api, html, loadSession, mount, render, session, toast } from '../lib.js';

const state = {
  open: false,
  expanded: false,
  busy: false,
  messages: [],
  orgId: null,
};

const ACTION_LABELS = {
  create_ticket: 'Create ticket',
  update_ticket: 'Update ticket',
  add_internal_note: 'Add internal note',
  manage_follow_up: 'Follow-up reminder',
  send_reminder: 'Send reminder',
  create_reply_template: 'Save reply template',
  add_member: 'Team member change',
  remove_member: 'Remove team member',
  revoke_invite: 'Revoke invitation',
  update_settings: 'Update workspace settings',
  create_api_key: 'Create API key',
  revoke_api_key: 'Revoke API key',
  change_plan: 'Change billing plan',
};

function getRoot() {
  let root = document.getElementById('copilot-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'copilot-root';
    document.body.appendChild(root);
  }
  return root;
}

export function unmountCopilot() {
  state.open = false;
  state.busy = false;
  state.messages = [];
  state.orgId = null;
  document.getElementById('copilot-root')?.remove();
}

function formatParamValue(val) {
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'boolean') return val ? tr('Yes') : tr('No');
  return String(val);
}

function renderParams(params) {
  const entries = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return '';
  return html`<dl class="copilot-params">
    ${entries.map(([k, v]) => html`<div><dt>${k}</dt><dd>${formatParamValue(v)}</dd></div>`)}
  </dl>`;
}

function renderMessage(msg, idx) {
  if (msg.role === 'user') {
    return html`<div class="copilot-msg copilot-msg-user"><div class="copilot-bubble">${msg.text}</div></div>`;
  }
  if (msg.error) {
    return html`<div class="copilot-msg copilot-msg-ai"><div class="copilot-bubble copilot-error">${msg.text}</div></div>`;
  }
  const hasAction = msg.proposal && msg.proposal.intent === 'execute_action';
  return html`<div class="copilot-msg copilot-msg-ai">
    <div class="copilot-bubble">
      <div class="prose">${msg.text}</div>
      ${hasAction ? html`
        <div class="copilot-confirm-card">
          <div class="copilot-confirm-head">
            <span class="badge status-pending">${tr(ACTION_LABELS[msg.proposal.action] || msg.proposal.action)}</span>
            ${msg.status === 'confirmed' ? html`<span class="badge status-resolved">${tr('Confirmed')}</span>` : ''}
            ${msg.status === 'cancelled' ? html`<span class="badge status-closed">${tr('Cancelled')}</span>` : ''}
          </div>
          <p class="copilot-confirm-summary">${msg.proposal.confirmationSummary}</p>
          ${renderParams(msg.proposal.params)}
          ${msg.status === 'pending' ? html`
            <div class="copilot-confirm-actions">
              <button type="button" class="btn btn-sm" data-copilot-confirm="${idx}" ?disabled="${state.busy}">${tr('Confirm')}</button>
              <button type="button" class="btn btn-ghost btn-sm" data-copilot-cancel="${idx}" ?disabled="${state.busy}">${tr('Cancel')}</button>
            </div>` : ''}
          ${msg.resultSummary ? html`<p class="small muted copilot-result">${msg.resultSummary}</p>` : ''}
          ${msg.inviteUrl ? html`<div class="copy-row copilot-invite"><input readonly value="${msg.inviteUrl}" /></div>` : ''}
          ${msg.apiKey ? html`<div class="copy-row copilot-invite"><input readonly value="${msg.apiKey}" /></div>` : ''}
        </div>` : ''}
    </div>
  </div>`;
}

function renderCopilot() {
  if (!session.user) return unmountCopilot();
  if (state.orgId && state.orgId !== session.user.orgId) {
    state.messages = [];
  }
  state.orgId = session.user.orgId;

  const root = getRoot();
  mount(root, html`
    <div class="copilot-widget">
      ${state.open ? html`
        <section class="copilot-drawer card ${state.expanded ? 'is-expanded' : ''}" aria-label="${tr('AI Copilot')}">
          <header class="copilot-header">
            <div>
              <strong>${tr('AI Copilot')}</strong>
              <span class="small muted">${session.org?.name || ''}</span>
            </div>
            <div class="row-end">
              ${state.messages.length ? html`<button type="button" class="btn btn-ghost btn-sm" id="copilot-clear">${tr('Clear')}</button>` : ''}
              <button type="button" class="icon-btn" id="copilot-expand" title="${tr(state.expanded ? 'Restore size' : 'Expand')}">${state.expanded ? '⤡' : '⤢'}</button>
              <button type="button" class="icon-btn" id="copilot-close" title="${tr('Close')}">✕</button>
            </div>
          </header>
          <div class="copilot-body" id="copilot-body">
            ${state.messages.length ? state.messages.map(renderMessage) : html`
              <div class="copilot-empty">
                <p class="muted small">${tr('Ask about tickets or team stats, or tell me to update a ticket, invite a teammate, or change workspace settings.')}</p>
                <div class="copilot-prompts">
                  <button type="button" class="btn btn-ghost btn-sm" data-copilot-prompt="${tr('How many open and urgent tickets do we have?')}">${tr('How many open and urgent tickets do we have?')}</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-copilot-prompt="${tr('Who is on our support team and how many open tickets does each person have?')}">${tr('Team workload summary')}</button>
                </div>
              </div>`}
            ${state.busy ? html`<div class="copilot-msg copilot-msg-ai"><div class="copilot-bubble muted small">${tr('Thinking…')}</div></div>` : ''}
          </div>
          <form class="copilot-form" id="copilot-form">
            <input type="text" id="copilot-input" placeholder="${tr('Ask Copilot or give a command…')}" autocomplete="off" ?disabled="${state.busy}" />
            <button type="submit" class="btn btn-sm" ?disabled="${state.busy}">${tr('Send')}</button>
          </form>
        </section>` : ''}
      <button type="button" class="btn copilot-fab" id="copilot-toggle" aria-expanded="${state.open ? 'true' : 'false'}">
        ✦ ${tr('AI Copilot')}
      </button>
    </div>
  `);

  const bodyEl = $('#copilot-body', root);
  if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;

  $('#copilot-toggle', root).addEventListener('click', () => {
    state.open = !state.open;
    renderCopilot();
    if (state.open) $('#copilot-input', root)?.focus();
  });

  $('#copilot-close', root)?.addEventListener('click', () => {
    state.open = false;
    renderCopilot();
  });

  $('#copilot-expand', root)?.addEventListener('click', () => {
    state.expanded = !state.expanded;
    renderCopilot();
  });

  $('#copilot-clear', root)?.addEventListener('click', () => {
    state.messages = [];
    renderCopilot();
  });

  root.querySelectorAll('[data-copilot-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => sendPrompt(btn.dataset.copilotPrompt));
  });

  root.querySelectorAll('[data-copilot-confirm]').forEach((btn) => {
    btn.addEventListener('click', () => confirmAction(Number(btn.dataset.copilotConfirm)));
  });

  root.querySelectorAll('[data-copilot-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = state.messages[Number(btn.dataset.copilotCancel)];
      if (msg && msg.status === 'pending') {
        msg.status = 'cancelled';
        renderCopilot();
      }
    });
  });

  $('#copilot-form', root)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#copilot-input', root);
    const text = input?.value.trim();
    if (!text || state.busy) return;
    sendPrompt(text);
  });
}

async function sendPrompt(text) {
  const history = state.messages
    .filter((m) => !m.error)
    .slice(-8)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text }));

  state.messages.push({ role: 'user', text });
  state.busy = true;
  renderCopilot();

  try {
    const res = await api('POST', '/api/ai/copilot/chat', { message: text, history });
    state.messages.push({
      role: 'model',
      text: res.message,
      proposal: res,
      status: res.intent === 'execute_action' ? 'pending' : null,
    });
  } catch (err) {
    state.messages.push({
      role: 'model',
      error: true,
      text: err.message || tr('AI Copilot is currently unavailable. Please try again later.'),
    });
  } finally {
    state.busy = false;
    renderCopilot();
    $('#copilot-input', getRoot())?.focus();
  }
}

async function confirmAction(index) {
  const msg = state.messages[index];
  if (!msg || msg.status !== 'pending' || state.busy) return;
  state.busy = true;
  renderCopilot();

  try {
    const res = await api('POST', '/api/ai/copilot/execute', {
      action: msg.proposal.action,
      params: msg.proposal.params,
    });
    msg.status = 'confirmed';
    msg.resultSummary = res.summary || tr('Action completed.');
    if (res.inviteUrl) msg.inviteUrl = res.inviteUrl;
    if (res.apiKey) msg.apiKey = res.apiKey;
    toast(msg.resultSummary);
    await loadSession();
    if (location.pathname.startsWith('/app')) await render();
  } catch (err) {
    state.messages.push({
      role: 'model',
      error: true,
      text: err.message || tr('Could not execute action.'),
    });
  } finally {
    state.busy = false;
    renderCopilot();
  }
}

export function mountCopilot() {
  renderCopilot();
}
