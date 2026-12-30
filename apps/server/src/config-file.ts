/**
 * Per-machine, non-secret settings from ~/.chatao/config.json.
 *
 * Precedence (highest first): environment variable > config.json.
 * There are no hardcoded defaults: every setting must be set explicitly
 * in the environment (launch script / docker compose / .env) or in
 * config.json, or startup fails naming what is missing. Secrets,
 * endpoints, and models stay in the repo-root .env; CORS/cookie deploy
 * settings stay env-only.
 *
 * A missing config file is fine only when the environment sets every
 * value. A present but invalid
 * file (bad JSON, wrong types) is a startup error naming the file/field —
 * never a silent fallback, so a typo can't masquerade as "setting ignored".
 * Unknown keys warn and are ignored (forward compatibility).
 *
 * Paths in config.json (and the matching env vars) expand a leading `~/`
 * against the home directory. Other relative paths resolve as-is against
 * the server's working directory via path.resolve.
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface MachineConfig {
  /** Timeline Markdown export root. Env CHATAO_EXPORT_DIR. */
  exportDir: string;
  /** SQLite file path. Env CHATAO_DB. */
  dbPath: string;
  /** HTTP/WS listen port. Env PORT. */
  port: number;
  /** HTTP/WS listen host. Env HOST. */
  host: string;
  /** Config file consulted (may not exist). Env CHATAO_CONFIG. */
  configFile: string;
}

const KNOWN_KEYS = new Set(['exportDir', 'dbPath', 'port', 'host']);

/** Expand a leading `~/` (or bare `~`) against home; resolve the rest as-is. */
export function expandPath(raw: string, homeDir: string): string {
  if (raw === '~') return homeDir;
  if (raw.startsWith('~/')) return path.join(homeDir, raw.slice(2));
  return path.resolve(raw);
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const v = env[name]?.trim();
  return v ? v : undefined;
}

function parsePort(raw: string, source: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`${source}: port must be an integer 0-65535, got ${JSON.stringify(raw)}`);
  }
  return n;
}

interface FileConfig {
  exportDir?: string;
  dbPath?: string;
  port?: number;
  host?: string;
}

function readConfigFile(configFile: string, warn: (msg: string) => void): FileConfig {
  let text: string;
  try {
    text = readFileSync(configFile, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`config file ${configFile}: cannot read (${(err as Error).message})`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`config file ${configFile}: invalid JSON (${(err as Error).message})`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`config file ${configFile}: top level must be a JSON object`);
  }

  const out: FileConfig = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!KNOWN_KEYS.has(key)) {
      warn(`[chatao-server] config file ${configFile}: unknown key "${key}" ignored`);
      continue;
    }
    if (key === 'port') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw new Error(
          `config file ${configFile}: field "port" must be an integer 0-65535, got ${JSON.stringify(value)}`,
        );
      }
      out.port = value;
    } else {
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(
          `config file ${configFile}: field "${key}" must be a non-empty string, got ${JSON.stringify(value)}`,
        );
      }
      out[key as 'exportDir' | 'dbPath' | 'host'] = value.trim();
    }
  }
  return out;
}

export function resolveMachineConfig(opts: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  warn?: (msg: string) => void;
}): MachineConfig {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const warn = opts.warn ?? ((msg: string) => console.warn(msg));

  const configFile = expandPath(
    envValue(env, 'CHATAO_CONFIG') ?? path.join(homeDir, '.chatao', 'config.json'),
    homeDir,
  );
  const file = readConfigFile(configFile, warn);

  const exportDirRaw = envValue(env, 'CHATAO_EXPORT_DIR') ?? file.exportDir;
  const dbPathRaw = envValue(env, 'CHATAO_DB') ?? file.dbPath;
  const portRaw = envValue(env, 'PORT');
  const host = envValue(env, 'HOST') ?? file.host;
  const port =
    portRaw !== undefined ? parsePort(portRaw, 'env PORT') : file.port;

  const missing: string[] = [];
  if (!exportDirRaw) missing.push('CHATAO_EXPORT_DIR (or config.json "exportDir")');
  if (!dbPathRaw) missing.push('CHATAO_DB (or config.json "dbPath")');
  if (port === undefined) missing.push('PORT (or config.json "port")');
  if (!host) missing.push('HOST (or config.json "host")');
  if (missing.length > 0) {
    throw new Error(
      `missing required configuration: ${missing.join(', ')}. ` +
        `Set them in the environment (launch script / docker compose / .env) ` +
        `or in ${configFile}. There are no defaults.`,
    );
  }

  return {
    exportDir: expandPath(exportDirRaw!, homeDir),
    dbPath: expandPath(dbPathRaw!, homeDir),
    port: port!,
    host: host!,
    configFile,
  };
}
