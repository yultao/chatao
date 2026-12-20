import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveMachineConfig } from './config-file.js';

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

function parseDebounceMs(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 90_000;
}

function envFirst(...names: string[]): string | undefined {
  for (const name of names) {
    const v = process.env[name]?.trim();
    if (v) return v;
  }
  return undefined;
}

/**
 * Non-secret machine settings: env > ~/.chatao/config.json > default.
 * See config-file.ts. Secrets/endpoints/models stay in .env.
 */
const machine = resolveMachineConfig({
  defaults: {
    exportDir: path.join(os.homedir(), '.chatao', 'exports'),
    dbPath: path.resolve(__dirname, '../data/chatao.sqlite'),
    port: 8787,
    host: '0.0.0.0',
  },
});

export const config = {
  port: machine.port,
  host: machine.host,
  /** SQLite file path. Env CHATAO_DB, config dbPath, default apps/server/data/chatao.sqlite */
  dbPath: machine.dbPath,
  /** Config file consulted for machine settings (may not exist). */
  configFile: machine.configFile,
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
  exportDir: machine.exportDir,
  /**
   * Auto-export quiescence debounce: a segment exports this long after
   * its last message/event, once no bot is in-flight in the room.
   * Env CHATAO_AUTO_EXPORT_DEBOUNCE_MS, default 90000.
   */
  autoExportDebounceMs: parseDebounceMs(process.env.CHATAO_AUTO_EXPORT_DEBOUNCE_MS),
  /**
   * Segment classifier (OpenAI-compatible chat completions). Picks an
   * existing project folder under exportDir, or the segment stays in
   * _inbox. Env CHATAO_CLASSIFY_BASE_URL/MODEL/API_KEY, falling back to
   * OPENAI_BASE_URL/MODEL/API_KEY, then local Ollama qwen3.
   */
  classify: {
    baseUrl:
      envFirst('CHATAO_CLASSIFY_BASE_URL', 'OPENAI_BASE_URL') ??
      'http://127.0.0.1:11434/v1',
    model: envFirst('CHATAO_CLASSIFY_MODEL', 'OPENAI_MODEL') ?? 'qwen3',
    apiKey: envFirst('CHATAO_CLASSIFY_API_KEY', 'OPENAI_API_KEY'),
  },
} as const;
