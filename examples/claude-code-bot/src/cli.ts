/**
 * Claude Code CLI adapter — non-interactive spawn (`claude -p`), not a TTY.
 *
 * Env:
 *   CLAUDE_BIN / CLAUDE_CODE_BIN  — path or command (default: `claude`)
 *   CLAUDE_WORKDIR / CHATAO_WORKDIR — child cwd (default: process.cwd())
 *   CLAUDE_STREAM=1               — `--output-format stream-json` (else `json`)
 *   CLAUDE_VERBOSE=0              — omit `--verbose` (default: on for stream-json;
 *                                   Claude Code requires `--verbose` with
 *                                   `--print --output-format stream-json`)
 *   CLAUDE_TIMEOUT_MS             — kill hung child (default 120000)
 *   CLAUDE_ALLOWED_TOOLS          — space/comma list → `--allowedTools …`
 *   CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=1
 *     → `--dangerously-skip-permissions` (DANGEROUS: bypasses tool prompts;
 *        only use in an isolated sandbox / trusted workdir)
 *   CLAUDE_MOCK=1                 — offline mock (no binary)
 *   CHATAO_CLAUDE_PROVIDER        — `ollama` | `anthropic` (unset → anthropic;
 *                                   `dev-up.sh` exports ollama for Dev Team bots)
 *     ollama: child gets ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN=ollama /
 *             ANTHROPIC_API_KEY="" (skips /login) and argv `--model <CHATAO_CLAUDE_MODEL>`
 *     anthropic: inherit ANTHROPIC_* as-is; no forced --model
 *   CHATAO_CLAUDE_MODEL           — ollama only (default `qwen3`) → `--model`
 *   CHATAO_CLAUDE_OLLAMA_BASE_URL — ollama only (default `http://127.0.0.1:11434`)
 *
 * Turns:
 *   First:  claude -p "<text>" --output-format json|stream-json [--verbose] [tool flags]
 *   Later:  … -r <session_id> …
 *
 * Work is serialized per workdir (one in-flight Claude child at a time).
 */
import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { delimiter, isAbsolute, resolve as resolvePath } from 'node:path';

export type ClaudeOutputFormat = 'json' | 'stream-json';

export type ClaudeDelta = {
  /** Incremental text (may be empty on control frames). */
  delta: string;
  /** Accumulated assistant text so far. */
  text: string;
  done: boolean;
  sessionId?: string;
};

export type ClaudeTurnInput = {
  prompt: string;
  /** Prior Claude `session_id` from JSON / stream-json (maps to `-r`). */
  resumeSessionId?: string;
};

export type ClaudeProvider = 'anthropic' | 'ollama';

export type ClaudeRunner = {
  mode: 'live' | 'mock';
  stream: boolean;
  bin: string;
  workdir: string;
  provider: ClaudeProvider;
  /** Set when provider=ollama (passed as `--model`). */
  model?: string;
  run: (input: ClaudeTurnInput) => AsyncIterable<ClaudeDelta>;
};

/** Default Ollama Anthropic-compat root (not the OpenAI `/v1` path). */
export const DEFAULT_CLAUDE_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_CLAUDE_OLLAMA_MODEL = 'qwen3';
export const OLLAMA_ANTHROPIC_AUTH_TOKEN = 'ollama';

export function resolveClaudeBin(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_BIN?.trim() || env.CLAUDE_CODE_BIN?.trim() || 'claude';
}

/**
 * Single switch for Claude backend. No NOTES/.env / multi-file fallbacks —
 * `CHATAO_CLAUDE_PROVIDER` only (`ollama`, or `anthropic` when unset/other).
 * Bootstrap (`dev-up.sh`) defaults the exported value to `ollama`.
 */
export function resolveClaudeProvider(
  env: NodeJS.ProcessEnv = process.env,
): ClaudeProvider {
  const raw = env.CHATAO_CLAUDE_PROVIDER?.trim().toLowerCase();
  if (raw === 'ollama') return 'ollama';
  return 'anthropic';
}

/** Model for `--model` when provider=ollama. Ignored for anthropic. */
export function resolveClaudeOllamaModel(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env.CHATAO_CLAUDE_MODEL?.trim() || DEFAULT_CLAUDE_OLLAMA_MODEL;
}

export function resolveClaudeOllamaBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env.CHATAO_CLAUDE_OLLAMA_BASE_URL?.trim() || DEFAULT_CLAUDE_OLLAMA_BASE_URL
  );
}

/**
 * Child process env for one Claude spawn.
 * ollama: force Anthropic-compat locals (BASE_URL, AUTH_TOKEN, empty API_KEY).
 * anthropic: inherit unchanged (no forced overrides).
 */
export function buildClaudeChildEnv(
  env: NodeJS.ProcessEnv = process.env,
  provider: ClaudeProvider = resolveClaudeProvider(env),
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (provider === 'ollama') {
    childEnv.ANTHROPIC_BASE_URL = resolveClaudeOllamaBaseUrl(env);
    childEnv.ANTHROPIC_AUTH_TOKEN = OLLAMA_ANTHROPIC_AUTH_TOKEN;
    childEnv.ANTHROPIC_API_KEY = '';
  }
  return childEnv;
}

export function resolveClaudeWorkdir(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.CLAUDE_WORKDIR?.trim() || env.CHATAO_WORKDIR?.trim();
  return raw ? resolvePath(raw) : process.cwd();
}

export function resolveClaudeTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.CLAUDE_TIMEOUT_MS?.trim();
  if (!raw) return 120_000;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 120_000;
}

export function preferStreamJson(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAUDE_STREAM === '1' || env.CLAUDE_STREAM === 'true';
}

/**
 * Claude Code `--print --output-format stream-json` fails without `--verbose`
 * ("stream-json requires --verbose"). Default on for stream-json; set
 * CLAUDE_VERBOSE=0 to opt out (json-only runs).
 */
export function preferClaudeVerbose(
  env: NodeJS.ProcessEnv = process.env,
  outputFormat?: ClaudeOutputFormat,
): boolean {
  const raw = env.CLAUDE_VERBOSE?.trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true;
  // Default: required for stream-json under --print; also helps surface errors.
  return outputFormat === 'stream-json' || preferStreamJson(env);
}

export function forceMock(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAUDE_MOCK === '1' || env.CLAUDE_MOCK === 'true';
}

/** True when `bin` resolves on PATH or as an absolute executable. */
export function isClaudeCliAvailable(bin = resolveClaudeBin()): boolean {
  if (isAbsolute(bin)) {
    try {
      accessSync(bin, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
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

export function resolveAllowedTools(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.CLAUDE_ALLOWED_TOOLS?.trim();
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolveDangerouslySkipPermissions(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const v = env.CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS?.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

/** Build argv for a non-interactive Claude Code turn. */
export function buildClaudeArgs(
  input: ClaudeTurnInput,
  opts: {
    outputFormat: ClaudeOutputFormat;
    allowedTools?: string[];
    dangerouslySkipPermissions?: boolean;
    /**
     * Pass `--verbose`. Required by current Claude Code CLI when using
     * `--print --output-format stream-json`; also surfaces errors on stderr.
     * Default: true for stream-json.
     */
    verbose?: boolean;
    /** When set (ollama provider), pass `--model <name>`. */
    model?: string;
  },
): string[] {
  const args: string[] = ['-p', input.prompt, '--output-format', opts.outputFormat];
  const verbose =
    opts.verbose ?? (opts.outputFormat === 'stream-json');
  if (verbose) {
    args.push('--verbose');
  }
  if (opts.model?.trim()) {
    args.push('--model', opts.model.trim());
  }
  if (input.resumeSessionId) {
    args.push('-r', input.resumeSessionId);
  }
  const tools = opts.allowedTools ?? [];
  if (tools.length > 0) {
    args.push('--allowedTools', ...tools);
  }
  if (opts.dangerouslySkipPermissions) {
    args.push('--dangerously-skip-permissions');
  }
  return args;
}

/** Per-workdir FIFO: at most one Claude child in flight for a given cwd. */
const workdirQueues = new Map<string, Promise<unknown>>();

export function enqueueForWorkdir<T>(workdir: string, task: () => Promise<T>): Promise<T> {
  const key = resolvePath(workdir);
  const prev = workdirQueues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  workdirQueues.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

function extractTextFromUnknown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const obj = value as Record<string, unknown>;
  for (const key of ['result', 'text', 'content', 'message', 'output']) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) return v;
  }
  if (Array.isArray(obj.content)) {
    const parts: string[] = [];
    for (const block of obj.content) {
      if (typeof block === 'string') {
        parts.push(block);
        continue;
      }
      if (block && typeof block === 'object') {
        const b = block as Record<string, unknown>;
        if (typeof b.text === 'string') parts.push(b.text);
      }
    }
    return parts.join('');
  }
  return '';
}

function extractSessionId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const obj = value as Record<string, unknown>;
  const sid = obj.session_id ?? obj.sessionId;
  return typeof sid === 'string' && sid.trim() ? sid.trim() : undefined;
}

/** Parse one-shot `--output-format json` stdout. */
export function parseJsonResult(stdout: string): { text: string; sessionId?: string } {
  const trimmed = stdout.trim();
  if (!trimmed) return { text: '' };
  // Some CLI builds may print a trailing JSON object after logs — take the last `{…}` block.
  let jsonText = trimmed;
  const lastBrace = trimmed.lastIndexOf('{');
  if (lastBrace > 0) {
    jsonText = trimmed.slice(lastBrace);
  }
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    const text = extractTextFromUnknown(parsed);
    const sessionId = extractSessionId(parsed);
    return sessionId ? { text, sessionId } : { text };
  } catch {
    return { text: trimmed };
  }
}

type StreamParseState = {
  text: string;
  sessionId?: string;
};

/** Apply one stream-json NDJSON line; returns a delta if text grew (or final). */
export function applyStreamJsonLine(
  state: StreamParseState,
  line: string,
): ClaudeDelta | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;

  const sid = extractSessionId(obj) ?? extractSessionId(obj.message);
  if (sid) state.sessionId = sid;

  const type = typeof obj.type === 'string' ? obj.type : '';
  const subtype = typeof obj.subtype === 'string' ? obj.subtype : '';

  // Terminal result frame.
  if (type === 'result' || subtype === 'success' || subtype === 'error') {
    const finalText = extractTextFromUnknown(obj) || state.text;
    state.text = finalText;
    return {
      delta: '',
      text: state.text,
      done: true,
      ...(state.sessionId ? { sessionId: state.sessionId } : {}),
    };
  }

  // Assistant / content / stream_event style deltas.
  let piece = '';
  if (type === 'assistant' || type === 'message' || type === 'content_block_delta') {
    piece = extractTextFromUnknown(obj) || extractTextFromUnknown(obj.message);
  } else if (type === 'stream_event') {
    const event = obj.event;
    if (event && typeof event === 'object') {
      const ev = event as Record<string, unknown>;
      if (typeof ev.delta === 'object' && ev.delta) {
        const d = ev.delta as Record<string, unknown>;
        if (typeof d.text === 'string') piece = d.text;
      } else if (typeof ev.text === 'string') {
        piece = ev.text;
      }
    }
  } else if (typeof obj.delta === 'string') {
    piece = obj.delta;
  }

  if (!piece) {
    // Still surface session_id-only frames without text.
    if (sid) {
      return {
        delta: '',
        text: state.text,
        done: false,
        sessionId: sid,
      };
    }
    return null;
  }

  // If the frame carries full text, prefer that; else append incremental piece.
  const full = extractTextFromUnknown(obj);
  if (full && full.length >= state.text.length && full.startsWith(state.text)) {
    const delta = full.slice(state.text.length) || piece;
    state.text = full;
    return {
      delta,
      text: state.text,
      done: false,
      ...(state.sessionId ? { sessionId: state.sessionId } : {}),
    };
  }

  state.text += piece;
  return {
    delta: piece,
    text: state.text,
    done: false,
    ...(state.sessionId ? { sessionId: state.sessionId } : {}),
  };
}

async function* mockClaudeStream(input: ClaudeTurnInput): AsyncIterable<ClaudeDelta> {
  const sessionId =
    input.resumeSessionId ?? `mock-session-${Date.now().toString(36)}`;
  const reply = input.resumeSessionId
    ? `Mock Claude resume (${sessionId.slice(0, 12)}): ${input.prompt.trim().slice(0, 100) || '(empty)'}`
    : `Mock Claude reply: ${input.prompt.trim().slice(0, 120) || '(empty)'}`;
  const parts = reply.match(/\S+\s*/g) ?? [reply];
  let text = '';
  yield { delta: '', text: '', done: false, sessionId };
  for (const part of parts) {
    text += part;
    yield { delta: part, text, done: false, sessionId };
    await new Promise((r) => setTimeout(r, 20));
  }
  yield { delta: '', text, done: true, sessionId };
}

function spawnClaudeJson(opts: {
  bin: string;
  args: string[];
  workdir: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(opts.bin, opts.args, {
      cwd: opts.workdir,
      env: opts.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
      }, 2_000).unref();
      if (!settled) {
        settled = true;
        reject(new Error(`Claude Code CLI timed out after ${opts.timeoutMs}ms`));
      }
    }, opts.timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `Claude Code CLI exited ${code}: ${(stderr || stdout).trim().slice(0, 400) || '(no output)'}`,
        ),
      );
    });
  });
}

async function* spawnClaudeStreamJson(opts: {
  bin: string;
  args: string[];
  workdir: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
}): AsyncIterable<ClaudeDelta> {
  const child = spawn(opts.bin, opts.args, {
    cwd: opts.workdir,
    env: opts.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const state: StreamParseState = { text: '' };
  let stderr = '';
  let buffer = '';
  let timedOut = false;
  let streamError: Error | null = null;
  const pending: ClaudeDelta[] = [];
  let wake: (() => void) | null = null;
  let closed = false;

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGTERM');
    setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL');
    }, 2_000).unref();
  }, opts.timeoutMs);

  const push = (d: ClaudeDelta) => {
    pending.push(d);
    wake?.();
  };

  child.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const delta = applyStreamJsonLine(state, line);
      if (delta) push(delta);
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  child.on('error', (err) => {
    streamError = err;
    wake?.();
  });
  child.on('close', (code) => {
    clearTimeout(timer);
    if (buffer.trim()) {
      const delta = applyStreamJsonLine(state, buffer);
      if (delta) push(delta);
      buffer = '';
    }
    if (timedOut) {
      streamError = new Error(`Claude Code CLI timed out after ${opts.timeoutMs}ms`);
    } else if (code !== 0 && code !== null) {
      streamError = new Error(
        `Claude Code CLI exited ${code}: ${(stderr || state.text).trim().slice(0, 400) || '(no output)'}`,
      );
    } else if (!pending.some((p) => p.done)) {
      // Ensure a terminal frame even if the CLI omitted `type: result`.
      push({
        delta: '',
        text: state.text,
        done: true,
        ...(state.sessionId ? { sessionId: state.sessionId } : {}),
      });
    }
    closed = true;
    wake?.();
  });

  while (!closed || pending.length > 0) {
    if (pending.length === 0) {
      await new Promise<void>((r) => {
        wake = r;
      });
      wake = null;
    }
    while (pending.length > 0) {
      const next = pending.shift()!;
      yield next;
      if (next.done) {
        clearTimeout(timer);
        return;
      }
    }
    if (streamError) {
      clearTimeout(timer);
      throw streamError;
    }
  }
  if (streamError) throw streamError;
}

export function createClaudeRunner(
  env: NodeJS.ProcessEnv = process.env,
): ClaudeRunner {
  const bin = resolveClaudeBin(env);
  const workdir = resolveClaudeWorkdir(env);
  const timeoutMs = resolveClaudeTimeoutMs(env);
  const stream = preferStreamJson(env);
  const outputFormat: ClaudeOutputFormat = stream ? 'stream-json' : 'json';
  const verbose = preferClaudeVerbose(env, outputFormat);
  const allowedTools = resolveAllowedTools(env);
  const dangerouslySkipPermissions = resolveDangerouslySkipPermissions(env);
  const provider = resolveClaudeProvider(env);
  const model =
    provider === 'ollama' ? resolveClaudeOllamaModel(env) : undefined;
  const mock = forceMock(env) || !isClaudeCliAvailable(bin);

  if (mock) {
    return {
      mode: 'mock',
      stream,
      bin,
      workdir,
      provider,
      ...(model ? { model } : {}),
      run(input) {
        return (async function* () {
          const frames = await enqueueForWorkdir(workdir, async () => {
            const out: ClaudeDelta[] = [];
            for await (const d of mockClaudeStream(input)) out.push(d);
            return out;
          });
          for (const f of frames) yield f;
        })();
      },
    };
  }

  return {
    mode: 'live',
    stream,
    bin,
    workdir,
    provider,
    ...(model ? { model } : {}),
    run(input) {
      const args = buildClaudeArgs(input, {
        outputFormat,
        allowedTools,
        dangerouslySkipPermissions,
        verbose,
        ...(model ? { model } : {}),
      });
      const childEnv = buildClaudeChildEnv(env, provider);

      if (stream) {
        return (async function* () {
          // Materialize under the queue lock so the next turn waits for the child.
          const frames = await enqueueForWorkdir(workdir, async () => {
            const out: ClaudeDelta[] = [];
            for await (const d of spawnClaudeStreamJson({
              bin,
              args,
              workdir,
              timeoutMs,
              env: childEnv,
            })) {
              out.push(d);
            }
            return out;
          });
          for (const f of frames) yield f;
        })();
      }

      return (async function* () {
        const { stdout } = await enqueueForWorkdir(workdir, () =>
          spawnClaudeJson({
            bin,
            args,
            workdir,
            timeoutMs,
            env: childEnv,
          }),
        );
        const parsed = parseJsonResult(stdout);
        yield {
          delta: parsed.text,
          text: parsed.text,
          done: true,
          ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        };
      })();
    },
  };
}
