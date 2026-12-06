import { requireApiKey } from '../auth.js';
import { validate } from '../validate.js';
import { PRIORITIES, STATUSES, createTicket, getTicketByNumber, listMessages, queryTickets, ticketDto, updateTicket } from '../tickets.js';

/** Public REST API (v1), authenticated with workspace API keys. */
export function registerApiV1Routes(router) {
  const org = (ctx) => ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.apiOrgId);

  router.get('/api/v1/tickets', requireApiKey, (ctx) => {
    const q = Object.fromEntries(ctx.query);
    const { tickets, total, page, pageSize } = queryTickets(ctx.db, ctx.apiOrgId, { ...q, assignee: undefined });
    return { data: tickets, total, page, pageSize };
  });

  router.post('/api/v1/tickets', requireApiKey, (ctx) => {
    const data = validate(ctx.body, {
      email: { type: 'email', required: true },
      name: { type: 'string', max: 80 },
      subject: { type: 'string', required: true, min: 3, max: 150, label: 'subject' },
      description: { type: 'string', required: true, min: 1, max: 10000, label: 'description' },
      category: { type: 'string', max: 60 },
      priority: { type: 'enum', values: PRIORITIES },
    });
    const t = createTicket(ctx.db, org(ctx), { ...data, source: 'api' });
    return [201, { data: ticketDto(getTicketByNumber(ctx.db, ctx.apiOrgId, t.number)) }];
  });

  router.get('/api/v1/tickets/:number', requireApiKey, (ctx) => {
    const t = getTicketByNumber(ctx.db, ctx.apiOrgId, ctx.params.number);
    return { data: { ...ticketDto(t), messages: listMessages(ctx.db, t.id, { includeInternal: false }) } };
  });

  router.patch('/api/v1/tickets/:number', requireApiKey, (ctx) => {
    const data = validate(ctx.body, {
      status: { type: 'enum', values: STATUSES },
      priority: { type: 'enum', values: PRIORITIES },
    });
    const t = getTicketByNumber(ctx.db, ctx.apiOrgId, ctx.params.number);
    updateTicket(ctx.db, t, data, 'API');
    return { data: ticketDto(getTicketByNumber(ctx.db, ctx.apiOrgId, t.number)) };
  });
}
