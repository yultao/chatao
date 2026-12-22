/**
 * Screenshot-dir resolution: CHATAO_SCREENSHOT_DIR env >
 * ~/.chatao/config.json `screenshotDir` > <bot workdir>/screenshots.
 * George configures the folder per machine; unconfigured, screenshots
 * dropped into the bot workdir's screenshots/ subfolder are watched
 * (subfolder, not the workdir itself, so bot files — ledger, lock,
 * MCP config, skills — never mix with screenshots).
 * CHATAO_CONFIG points at a different config file. Invalid config
 * fails startup naming file + field, never a silent fallback (same
 * rule as the server and curatao-bot; small deliberate duplicate —
 * server config module is not importable from a bot package).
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

/** Bot workdir: CHATAO_WORKDIR / CLAUDE_WORKDIR, else ~/Taobots/taobot_watcher. */
export function resolveWorkdir(opts?: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): string {
  const env = opts?.env ?? process.env;
  const homeDir = opts?.homeDir ?? os.homedir();
  const fromEnv = envValue(env, 'CHATAO_WORKDIR') ?? envValue(env, 'CLAUDE_WORKDIR');
  if (fromEnv) return expandPath(fromEnv, homeDir);
  return path.join(homeDir, 'Taobots', 'taobot_watcher');
}

export function resolveScreenshotDir(opts?: {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  workdir?: string;
}): string {
  const env = opts?.env ?? process.env;
  const homeDir = opts?.homeDir ?? os.homedir();
  const workdir = opts?.workdir ?? resolveWorkdir({ env, homeDir });

  const fromEnv = envValue(env, 'CHATAO_SCREENSHOT_DIR');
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
      return path.join(workdir, 'screenshots');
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

  const screenshotDir = (parsed as Record<string, unknown>)['screenshotDir'];
  if (screenshotDir === undefined) return path.join(workdir, 'screenshots');
  if (typeof screenshotDir !== 'string' || !screenshotDir.trim()) {
    throw new Error(
      `config file ${configFile}: field "screenshotDir" must be a non-empty string, got ${JSON.stringify(screenshotDir)}`,
    );
  }
  return expandPath(screenshotDir.trim(), homeDir);
}
