/**
 * Cursor CLI (`agent` / `cursor-agent`) spawn helpers.
 *
 * Preferred invocation (print / unattended):
 *   agent -p "<prompt>" --output-format json|stream-json [--resume <chatId>] …
 *
 * First chat id: `agent create-chat` (optional `--workspace`).
 */
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { delimiter, isAbsolute, resolve as resolvePath } from 'node:path';

export type CursorOutputFormat = 'json' | 'stream-json';

export interface CursorCliConfig {
  bin: string;
  workdir: string;
  model?: string;
  force: boolean;
  yolo: boolean;
  trust: boolean;
  worktree?: string | true;
  outputFormat: CursorOutputFormat;
  streamPartial: boolean;
  timeoutMs: number;
  extraArgs: string[];
}

export interface CursorPartialEvent {
  text: string;
  delta?: string;
  chatId?: string;
  done: boolean;
  rawType?: string;
}

export interface CursorRunResult {
  text: string;
  chatId?: string;
  stdout: string;
  exitCode: number;
}

export function resolveCursorBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.CURSOR_AGENT_BIN?.trim();
  if (override) return override;
  if (isCliOnPath('agent')) return 'agent';
  if (isCliOnPath('cursor-agent')) return 'cursor-agent';
  return 'agent';
}

export function isCursorCliAvailable(bin = resolveCursorBin()): boolean {
  if (isAbsolute(bin)) {
    try {
      accessSync(bin, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  return isCliOnPath(bin);
}

function isCliOnPath(bin: string): boolean {
  const pathEnv = process.env.PATH ?? '';
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    try {
      accessSync(`${dir}/${bin}`, fsConstants.X_OK);
      return true;
    } catch {
      // try next
    }
  }
  return false;
}

export function loadCursorCliConfig(env: NodeJS.ProcessEnv = process.env): CursorCliConfig {
  const workdir = resolvePath(
    env.CURSOR_WORKDIR?.trim() || env.CHATAO_WORKDIR?.trim() || process.cwd(),
  );
  const model = env.CURSOR_MODEL?.trim() || undefined;
  const force = truthy(env.CURSOR_FORCE) || truthy(env.CURSOR_YOLO);
  const yolo = truthy(env.CURSOR_YOLO);
  const trust = env.CURSOR_TRUST === undefined ? true : truthy(env.CURSOR_TRUST);
  const formatRaw = (env.CURSOR_OUTPUT_FORMAT?.trim() || 'stream-json').toLowerCase();
  const outputFormat: CursorOutputFormat =
    formatRaw === 'json' ? 'json' : 'stream-json';
  const streamPartial =
    outputFormat === 'stream-json' &&
    (env.CURSOR_STREAM_PARTIAL === undefined ? true : truthy(env.CURSOR_STREAM_PARTIAL));
  const timeoutMs = Number(env.CURSOR_TIMEOUT_MS ?? 600_000);
  const extraArgs = (env.CURSOR_EXTRA_ARGS?.trim() || '')
    .split(/\s+/)
    .filter(Boolean);

  let worktree: string | true | undefined;
  const wt = env.CURSOR_WORKTREE?.trim();
  if (wt === '1' || wt?.toLowerCase() === 'true') worktree = true;
  else if (wt) worktree = wt;

  return {
    bin: resolveCursorBin(env),
    workdir,
    ...(model ? { model } : {}),
    force,
    yolo,
    trust,
    ...(worktree !== undefined ? { worktree } : {}),
    outputFormat,
    streamPartial,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 600_000,
    extraArgs,
  };
}

function truthy(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

/** Create a new Cursor chat id (for BotSession.runtimeSessionId). */
export function createCursorChat(cfg: CursorCliConfig): string {
  const args = ['create-chat', '--workspace', cfg.workdir];
  const res = spawnSync(cfg.bin, args, {
    encoding: 'utf8',
    env: process.env,
    cwd: cfg.workdir,
    timeout: 30_000,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `create-chat exited ${res.status}: ${(res.stderr || res.stdout || '').trim().slice(0, 400)}`,
    );
  }
  const lines = (res.stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const chatId = lines[lines.length - 1];
  if (!chatId) throw new Error('create-chat returned no chat id');
  return chatId;
}

export async function runCursorAgent(input: {
  cfg: CursorCliConfig;
  prompt: string;
  chatId?: string;
  onPartial?: (ev: CursorPartialEvent) => void;
}): Promise<CursorRunResult> {
  const { cfg, prompt, chatId, onPartial } = input;
  const args = buildArgs(cfg, prompt, chatId);

  return new Promise((resolve, reject) => {
    const child = spawn(cfg.bin, args, {
      cwd: cfg.workdir,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let accText = '';
    let seenChatId = chatId;
    let lineBuf = '';

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Cursor CLI timed out after ${cfg.timeoutMs}ms`));
    }, cfg.timeoutMs);

    const handleChunk = (chunk: string) => {
      if (cfg.outputFormat !== 'stream-json') return;
      lineBuf += chunk;
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() ?? '';
      for (const line of parts) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parsed = parseStreamLine(trimmed, accText);
        if (!parsed) continue;
        if (parsed.chatId) seenChatId = parsed.chatId;
        if (parsed.text) accText = parsed.text;
        onPartial?.(parsed);
      }
    };

    child.stdout.on('data', (buf: Buffer) => {
      const s = buf.toString('utf8');
      stdout += s;
      handleChunk(s);
    });
    child.stderr.on('data', (buf: Buffer) => {
      stderr += buf.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (lineBuf.trim()) handleChunk('\n');

      const exitCode = code ?? 1;
      if (cfg.outputFormat === 'json') {
        const extracted = extractJsonResult(stdout);
        if (extracted.chatId) seenChatId = extracted.chatId;
        if (extracted.text) accText = extracted.text;
      } else if (!accText.trim()) {
        const extracted = extractJsonResult(stdout) || extractResultFromNdjson(stdout);
        if (extracted?.chatId) seenChatId = extracted.chatId;
        if (extracted?.text) accText = extracted.text;
      }

      if (exitCode !== 0 && !accText.trim()) {
        reject(
          new Error(
            `Cursor CLI exited ${exitCode}: ${(stderr || stdout).trim().slice(0, 500) || '(no output)'}`,
          ),
        );
        return;
      }

      const text = accText.trim();
      onPartial?.({ text, done: true, ...(seenChatId ? { chatId: seenChatId } : {}) });
      resolve({
        text,
        stdout,
        exitCode,
        ...(seenChatId ? { chatId: seenChatId } : {}),
      });
    });
  });
}

function buildArgs(cfg: CursorCliConfig, prompt: string, chatId?: string): string[] {
  const args: string[] = [...cfg.extraArgs];

  if (chatId) {
    args.push('--resume', chatId);
  }

  args.push('-p', prompt);
  args.push('--output-format', cfg.outputFormat);

  if (cfg.streamPartial && cfg.outputFormat === 'stream-json') {
    args.push('--stream-partial-output');
  }

  args.push('--workspace', cfg.workdir);

  if (cfg.model) {
    args.push('--model', cfg.model);
  }
  if (cfg.trust) {
    args.push('--trust');
  }
  if (cfg.yolo) {
    args.push('--yolo');
  } else if (cfg.force) {
    args.push('--force');
  }

  if (cfg.worktree === true) {
    args.push('--worktree');
  } else if (typeof cfg.worktree === 'string') {
    args.push('--worktree', cfg.worktree);
  }

  return args;
}

function parseStreamLine(
  line: string,
  prevText: string,
): CursorPartialEvent | null {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }

  const chatId = pickChatId(obj);
  const type = typeof obj.type === 'string' ? obj.type : undefined;

  if (type === 'result' || typeof obj.result === 'string') {
    const text =
      (typeof obj.result === 'string' && obj.result) ||
      extractTextFromMessage(obj.message) ||
      prevText;
    const ev: CursorPartialEvent = { text, done: true };
    if (type) ev.rawType = type;
    if (chatId) ev.chatId = chatId;
    return ev;
  }

  const snapshot =
    extractTextFromMessage(obj.message) ||
    (typeof obj.text === 'string' ? obj.text : undefined);
  const deltaOnly = typeof obj.delta === 'string' ? obj.delta : undefined;

  if (!snapshot && !deltaOnly && !chatId) return null;

  let text = prevText;
  let delta: string | undefined;

  if (snapshot) {
    if (!prevText || snapshot.startsWith(prevText) || snapshot.length >= prevText.length) {
      delta = snapshot.startsWith(prevText) ? snapshot.slice(prevText.length) : undefined;
      text = snapshot;
    }
  } else if (deltaOnly) {
    delta = deltaOnly;
    text = prevText + deltaOnly;
  }

  const ev: CursorPartialEvent = { text, done: false };
  if (type) ev.rawType = type;
  if (delta) ev.delta = delta;
  if (chatId) ev.chatId = chatId;
  return ev;
}

function pickChatId(obj: Record<string, unknown>): string | undefined {
  for (const key of ['session_id', 'chatId', 'chat_id', 'sessionId'] as const) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return undefined;
}

function extractTextFromMessage(message: unknown): string | undefined {
  if (!message || typeof message !== 'object') return undefined;
  const m = message as Record<string, unknown>;
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) {
    const parts: string[] = [];
    for (const c of m.content) {
      if (!c || typeof c !== 'object') continue;
      const block = c as Record<string, unknown>;
      if (typeof block.text === 'string') parts.push(block.text);
      else if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    }
    if (parts.length) return parts.join('');
  }
  if (typeof m.text === 'string') return m.text;
  return undefined;
}

function extractJsonResult(stdout: string): { text?: string; chatId?: string } {
  const trimmed = stdout.trim();
  if (!trimmed) return {};
  // Prefer last JSON object in output.
  const candidates = [trimmed];
  const lastBrace = trimmed.lastIndexOf('{');
  if (lastBrace > 0) candidates.push(trimmed.slice(lastBrace));
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c) as Record<string, unknown>;
      const text =
        (typeof obj.result === 'string' && obj.result) ||
        extractTextFromMessage(obj.message) ||
        (typeof obj.text === 'string' ? obj.text : undefined);
      const chatId = pickChatId(obj);
      if (text || chatId) return { ...(text ? { text } : {}), ...(chatId ? { chatId } : {}) };
    } catch {
      // try next
    }
  }
  return {};
}

function extractResultFromNdjson(stdout: string): { text?: string; chatId?: string } | null {
  let lastText: string | undefined;
  let lastChatId: string | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const obj = JSON.parse(t) as Record<string, unknown>;
      const chatId = pickChatId(obj);
      const text =
        (typeof obj.result === 'string' && obj.result) ||
        extractTextFromMessage(obj.message) ||
        (typeof obj.text === 'string' ? obj.text : undefined);
      if (text) lastText = text;
      if (chatId) lastChatId = chatId;
    } catch {
      // ignore
    }
  }
  if (!lastText && !lastChatId) return null;
  const out: { text?: string; chatId?: string } = {};
  if (lastText) out.text = lastText;
  if (lastChatId) out.chatId = lastChatId;
  return out;
}
