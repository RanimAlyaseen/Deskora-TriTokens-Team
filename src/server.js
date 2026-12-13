import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { openDb } from './db.js';
import { Router, HttpError, readJson, sendJson, serveStatic, securityHeaders, rateLimiter } from './http.js';
import { loadSessionUser } from './auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerPortalRoutes } from './routes/portal.js';
import { registerTicketRoutes } from './routes/tickets.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerApiV1Routes } from './routes/api-v1.js';
import { registerCopilotRoutes } from './routes/copilot.js';
import { processDueReminders } from './reminders.js';

export function createApp({ dbFile = config.dbFile, limits = {}, copilotGenerate } = {}) {
  const db = openDb(dbFile);
  const limiters = {
    auth: rateLimiter({ windowMs: 15 * 60_000, max: limits.auth ?? 30 }),
    portal: rateLimiter({ windowMs: 10 * 60_000, max: limits.portal ?? 20 }),
  };

  const router = new Router();
  router.get('/api/health', () => ({ ok: true }));
  registerAuthRoutes(router, { limiters });
  registerPortalRoutes(router, { limiters });
  registerTicketRoutes(router);
  registerAdminRoutes(router);
  registerApiV1Routes(router);
  registerCopilotRoutes(router, { generate: copilotGenerate });

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
      if (serveStatic(res, config.publicDir, pathname)) return;
      if (path.extname(pathname)) return sendJson(res, 404, { error: 'Not found' });
      // SPA fallback: client-side router handles everything else.
      return serveStatic(res, config.publicDir, '/index.html');
    }

    const started = Date.now();
    try {
      const match = router.match(req.method, pathname);
      if (!match) throw new HttpError(404, 'Endpoint not found');
      if (match.methodNotAllowed) throw new HttpError(405, 'Method not allowed');
      const ctx = {
        req,
        res,
        db,
        params: match.params,
        query: url.searchParams,
        body: await readJson(req),
        user: loadSessionUser(db, req),
        ip: req.socket.remoteAddress || 'unknown',
      };
      let result;
      for (const handler of match.route.handlers) {
        result = await handler(ctx);
      }
      const [status, data] = Array.isArray(result) ? result : [200, result];
      sendJson(res, status, data);
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message, details: err.details });
      } else {
        console.error(err);
        sendJson(res, 500, { error: 'Something went wrong on our side. Please try again.' });
      }
    } finally {
      if (process.env.LOG_REQUESTS === '1') console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
    }
  });

  const reminderTimer = setInterval(() => {
    try { processDueReminders(db); } catch (err) { console.error(err); }
  }, 30_000);
  reminderTimer.unref();
  server.on('close', () => clearInterval(reminderTimer));

  return { server, db };
}

// Start when run directly.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { server } = createApp();
  server.listen(config.port, config.host, () => {
    console.log(`\n  Deskora is running → ${config.appUrl}\n`);
  });
}
