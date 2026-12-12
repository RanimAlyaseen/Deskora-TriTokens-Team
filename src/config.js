import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(root, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const port = Number(process.env.PORT) || 3000;

export const config = {
  root,
  port,
  host: process.env.HOST || '127.0.0.1',
  appUrl: (process.env.APP_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  dbFile: process.env.DATABASE_FILE || path.join(root, 'data', 'deskora.db'),
  publicDir: path.join(root, 'public'),
  secureCookies: process.env.NODE_ENV === 'production',
  sessionDays: 14,
  logEmails: process.env.LOG_EMAILS !== '0',
};
