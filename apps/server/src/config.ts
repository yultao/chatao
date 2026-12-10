import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  /** SQLite file path. Defaults to apps/server/data/chatao.sqlite */
  dbPath: process.env.CHATAO_DB ?? path.resolve(__dirname, '../data/chatao.sqlite'),
  /** Cookie name for human HTTP/WS session auth. */
  sessionCookie: 'chatao_session',
  /** Session TTL in milliseconds (7 days). */
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  /** Cookie secure flag (enable behind HTTPS). */
  cookieSecure: process.env.COOKIE_SECURE === '1',
} as const;
