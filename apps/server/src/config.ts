import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseCorsOrigins(raw: string | undefined): true | string[] {
  const trimmed = raw?.trim();
  if (!trimmed) return true; // reflect request Origin (local / open)
  return trimmed
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseSameSite(raw: string | undefined, cookieSecure: boolean): 'lax' | 'strict' | 'none' {
  const v = raw?.trim().toLowerCase();
  if (v === 'none' || v === 'lax' || v === 'strict') return v;
  // Cross-site Static Site → API needs SameSite=None + Secure when cookies matter.
  // Client auth prefers Bearer (localStorage); cookies are best-effort.
  return cookieSecure ? 'none' : 'lax';
}

const cookieSecure = process.env.COOKIE_SECURE === '1';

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
  cookieSecure,
  /**
   * Cookie SameSite. Use `none` (+ Secure) for cross-site Static Site → API.
   * Prefer Bearer `sessionToken` on the client for Render; cookies may be blocked.
   */
  cookieSameSite: parseSameSite(process.env.COOKIE_SAMESITE, cookieSecure),
  /**
   * CORS allowed origins. Comma-separated list, e.g. `https://chatao-web.onrender.com`.
   * Unset → reflect request Origin (`origin: true`).
   */
  corsOrigins: parseCorsOrigins(process.env.CHATAO_CORS_ORIGINS),
  /** Root folder for timeline Markdown exports. Folder inside = topic. */
  exportDir: process.env.CHATAO_EXPORT_DIR ?? path.join(os.homedir(), '.chatao', 'exports'),
} as const;
