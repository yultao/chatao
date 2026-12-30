import { resolveMachineConfig } from './config-file.js';

function requiredEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    throw new Error(
      `missing required configuration: ${name}. ` +
        'Set it in the environment (launch script / docker compose / .env). ' +
        'There are no defaults.',
    );
  }
  return v;
}

/**
 * CORS allowed origins: comma-separated list, or "*" to reflect any
 * request Origin. Must be set explicitly — unset is a startup error,
 * never silently open.
 */
function parseCorsOrigins(raw: string): true | string[] {
  if (raw === '*') return true;
  const origins = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    throw new Error(
      'CHATAO_CORS_ORIGINS must be "*" or a comma-separated list of origins',
    );
  }
  return origins;
}

function parseCookieSecure(raw: string): boolean {
  if (raw === '1') return true;
  if (raw === '0') return false;
  throw new Error(`COOKIE_SECURE must be "0" or "1", got ${JSON.stringify(raw)}`);
}

function parseSameSite(raw: string): 'lax' | 'strict' | 'none' {
  const v = raw.toLowerCase();
  if (v === 'none' || v === 'lax' || v === 'strict') return v;
  throw new Error(
    `COOKIE_SAMESITE must be "lax", "strict", or "none", got ${JSON.stringify(raw)}`,
  );
}

/**
 * Non-secret machine settings: env > ~/.chatao/config.json, no defaults.
 * See config-file.ts. Secrets/endpoints/models stay in .env.
 */
const machine = resolveMachineConfig({});

export const config = {
  port: machine.port,
  host: machine.host,
  /** SQLite file path. Env CHATAO_DB or config.json dbPath. Required. */
  dbPath: machine.dbPath,
  /** Config file consulted for machine settings (may not exist). */
  configFile: machine.configFile,
  /** Cookie name for human HTTP/WS session auth. */
  sessionCookie: 'chatao_session',
  /** Session TTL in milliseconds (7 days). */
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  /** Cookie secure flag (enable behind HTTPS). Env COOKIE_SECURE=0|1. Required. */
  cookieSecure: parseCookieSecure(requiredEnv('COOKIE_SECURE')),
  /**
   * Cookie SameSite. Env COOKIE_SAMESITE=lax|strict|none. Required.
   * Use `none` (+ Secure) for cross-site Static Site → API.
   * Prefer Bearer `sessionToken` on the client for Render; cookies may be blocked.
   */
  cookieSameSite: parseSameSite(requiredEnv('COOKIE_SAMESITE')),
  /**
   * CORS allowed origins. Env CHATAO_CORS_ORIGINS. Required:
   * "*" reflects any Origin; otherwise a comma-separated list,
   * e.g. `https://chatao-web.onrender.com`.
   */
  corsOrigins: parseCorsOrigins(requiredEnv('CHATAO_CORS_ORIGINS')),
  /** Root folder for timeline Markdown exports. Folder inside = topic. */
  exportDir: machine.exportDir,
} as const;
