import { errorText, locale, tr } from './i18n.js';
// Core UI helpers: safe HTML templating, API client, router, toasts, formatting.

class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Raw(String(s));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

function renderValue(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return escape(v);
}

/** Tagged template: interpolations are HTML-escaped unless wrapped in raw() or nested html``. */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += renderValue(values[i]);
  });
  return new Raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function mount(el, view) {
  el.innerHTML = view instanceof Raw ? view.s : String(view);
}

// ---- API ------------------------------------------------------------------
export class ApiError extends Error {
  constructor(status, message, details) {
    super(errorText(message));
    this.status = status;
    this.details = details;
  }
}

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`, data.details);
  return data;
}

// ---- Session --------------------------------------------------------------
export const session = { user: null, org: null, loaded: false };

export async function loadSession() {
  try {
    const me = await api('GET', '/api/auth/me');
    session.user = me.user;
    session.org = me.org;
  } catch {
    session.user = null;
    session.org = null;
  }
  session.loaded = true;
  return session;
}

export function setSession(me) {
  session.user = me?.user || null;
  session.org = me?.org || null;
  session.loaded = true;
}

// ---- Router ---------------------------------------------------------------
const routes = [];
let cleanups = [];

export function route(pattern, handler) {
  const keys = [];
  const regex = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ regex, keys, handler });
}

/** Register a teardown function for the current page (timers, listeners). */
export const onLeave = (fn) => cleanups.push(fn);

export function navigate(to, { replace = false } = {}) {
  if (replace) history.replaceState({}, '', to);
  else history.pushState({}, '', to);
  render();
}

export async function render() {
  cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  cleanups = [];
  const { pathname } = location;
  const query = new URLSearchParams(location.search);
  for (const r of routes) {
    const m = r.regex.exec(pathname);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    try {
      await r.handler({ params, query, app: document.getElementById('app') });
    } catch (err) {
      console.error(err);
      mount(document.getElementById('app'), html`<div class="center-page"><div class="card narrow">
        <h2>${tr("Something went wrong")}</h2><p class="muted">${err.message}</p><a href="/" class="btn">${tr("Go home")}</a></div></div>`);
    }
    window.scrollTo(0, 0);
    return;
  }
}

export function startRouter() {
  window.addEventListener('popstate', render);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
    e.preventDefault();
    navigate(url.pathname + url.search);
  });
  render();
}

// ---- Toasts ---------------------------------------------------------------
export function toast(message, type = 'success') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = tr(message);
  box.appendChild(el);
  setTimeout(() => el.classList.add('hide'), 3200);
  setTimeout(() => el.remove(), 3700);
}

// ---- Forms ----------------------------------------------------------------
export function formData(form) {
  const out = {};
  for (const [k, v] of new FormData(form)) out[k] = typeof v === 'string' ? v : '';
  return out;
}

/** Wire a form to an async submit handler with loading state and field errors. */
export function bindForm(form, handler) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    $$('.field-error', form).forEach((n) => n.remove());
    $$('.invalid', form).forEach((n) => n.classList.remove('invalid'));
    const errBox = form.querySelector('.form-error');
    if (errBox) errBox.hidden = true;
    if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = tr('Please wait…'); }
    try {
      await handler(formData(form), form);
    } catch (err) {
      if (err.details) {
        for (const [field, msg] of Object.entries(err.details)) {
          const input = form.elements[field];
          if (input && input.type !== 'hidden') {
            input.classList.add('invalid');
            const p = document.createElement('p');
            p.className = 'field-error';
            p.textContent = errorText(msg);
            input.insertAdjacentElement('afterend', p);
          }
        }
      }
      if (errBox) { errBox.textContent = errorText(err.message); errBox.hidden = false; }
      else toast(err.message, 'error');
    } finally {
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = btn.dataset.label; }
    }
  });
}

// ---- Formatting -----------------------------------------------------------
export function timeAgo(iso) {
  if (!iso) return '';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 45) return tr('just now');
  const m = Math.round(s / 60);
  if (m < 60) return new Intl.RelativeTimeFormat(locale).format(-m, 'minute');
  const h = Math.round(m / 60);
  if (h < 24) return new Intl.RelativeTimeFormat(locale).format(-h, 'hour');
  const d = Math.round(h / 24);
  if (d < 30) return new Intl.RelativeTimeFormat(locale).format(-d, 'day');
  return new Date(iso).toLocaleDateString(locale);
}

export const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function fmtMinutes(min) {
  if (min === null || min === undefined) return '—';
  const unit = (n, unit) => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(n);
  if (min < 60) return unit(min, 'minute');
  const h = Math.floor(min / 60);
  if (h < 24) return [unit(h, 'hour'), unit(min % 60, 'minute')].join(' ');
  return [unit(Math.floor(h / 24), 'day'), unit(h % 24, 'hour')].join(' ');
}

export const cap = (s) => (s ? tr(s[0].toUpperCase() + s.slice(1)) : '');

export const statusBadge = (s) => html`<span class="badge status-${s}">${cap(s)}</span>`;
export const priorityBadge = (p) => html`<span class="badge prio-${p}"><i></i>${cap(p)}</span>`;

export function initials(name = '?') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}

/** Render multi-line user text safely with line breaks preserved (CSS white-space). */
export const text = (s) => html`<div class="prose">${s}</div>`;

/** Apply a brand color to an element via CSSOM (CSP-safe, no inline style attributes). */
export function applyBrand(el, color) {
  if (!el || !color) return;
  el.style.setProperty('--brand', color);
}

export function setTitle(t) {
  document.title = t ? `${tr(t)} · Deskora` : tr('Deskora — Customer support help desk');
}
