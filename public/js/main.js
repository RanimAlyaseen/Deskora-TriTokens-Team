import { initLanguage } from './i18n.js';
import { render, route, startRouter, loadSession } from './lib.js';
import { landingPage, loginPage, signupPage, invitePage, notFoundPage } from './views/public.js';
import { portalHome, portalTicket } from './views/portal.js';
import { overviewPage, ticketsPage, ticketPage } from './views/tickets.js';
import { settingsPage, teamPage, apiPage, billingPage, emailsPage } from './views/settings.js';

route('/', landingPage);
route('/login', loginPage);
route('/signup', signupPage);
route('/invite/:token', invitePage);

route('/portal/:slug', portalHome);
route('/portal/:slug/t/:token', portalTicket);

route('/app', overviewPage);
route('/app/tickets', ticketsPage);
route('/app/tickets/:number', ticketPage);
route('/app/team', teamPage);
route('/app/settings', settingsPage);
route('/app/api', apiPage);
route('/app/billing', billingPage);
route('/app/emails', emailsPage);

route('.*', notFoundPage);

// Keep unsent edits in memory while the current route redraws in the new language.
initLanguage(async () => {
  const page = location.href;
  const noteMode = !!document.querySelector('#composer.is-note');
  const fields = Array.from(document.querySelectorAll('#app form[id] [name]'))
    .filter(field => !field.readOnly && !field.disabled)
    .map(field => ({ formId: field.form.id, name: field.name, value: field.value, checked: field.checked }));
  await render();
  if (location.href !== page) return;
  if (noteMode) document.querySelector('#composer [data-mode="note"]')?.click();
  for (const saved of fields) {
    const form = document.getElementById(saved.formId);
    const field = Array.from(form?.elements || []).find(el => el.name === saved.name &&
      (el.type !== 'radio' || el.value === saved.value));
    if (!field) continue;
    if (field.type === 'radio' || field.type === 'checkbox') field.checked = saved.checked;
    else field.value = saved.value;
  }
  document.querySelector('#signup [name=orgName], #org-form [name=name]')?.dispatchEvent(new Event('input', { bubbles: true }));
});
loadSession().then(startRouter);
