import { route, startRouter, loadSession } from './lib.js';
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

loadSession().then(startRouter);
