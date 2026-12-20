/**
 * Export-dir resolution, identical to the server's (apps/server/src/
 * config-file.ts): CHATAO_EXPORT_DIR env > ~/.chatao/config.json
 * `exportDir` > ~/.chatao/exports. CHATAO_CONFIG points at a different
 * config file. A leading `~/` expands against home; other relative paths
 * resolve against the working directory.
 *
 * This is a small deliberate duplicate: the server's config module is not
 * importable from a bot package, and the bot must watch exactly the
 * directory the server captures into. Invalid config fails the same way
 * as the server — startup error naming the file and field, never a
 * silent fallback. Keep the two in sync if the rules change.
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function expandPath(raw: string, homeDir: string): string {
  if (raw === '~') return homeDir;
  if (raw.startsWith('~/')) return path.join(homeDir, raw.slice(2));
  return path.resolve(raw);
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const v = env[name]?.trim();
  return v ? v : undefined;
}

export function resolveExportDir(opts?: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): string {
  const env = opts?.env ?? process.env;
  const homeDir = opts?.homeDir ?? os.homedir();

  const fromEnv = envValue(env, 'CHATAO_EXPORT_DIR');
  if (fromEnv) return expandPath(fromEnv, homeDir);

  const configFile = expandPath(
    envValue(env, 'CHATAO_CONFIG') ?? path.join(homeDir, '.chatao', 'config.json'),
    homeDir,
  );
  let text: string;
  try {
    text = readFileSync(configFile, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return path.join(homeDir, '.chatao', 'exports');
    }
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

  const exportDir = (parsed as Record<string, unknown>)['exportDir'];
  if (exportDir === undefined) return path.join(homeDir, '.chatao', 'exports');
  if (typeof exportDir !== 'string' || !exportDir.trim()) {
    throw new Error(
      `config file ${configFile}: field "exportDir" must be a non-empty string, got ${JSON.stringify(exportDir)}`,
    );
  }
  return expandPath(exportDir.trim(), homeDir);
}
