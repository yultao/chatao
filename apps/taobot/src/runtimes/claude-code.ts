import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { delimiter, isAbsolute } from 'node:path';
import type { RuntimeAdapter, RuntimeContext, RuntimeResult } from './types.js';

/**
 * Claude Code Runtime — CLI adapter with persistent session when `claude` is available.
 *
 * Env:
 *   CLAUDE_CODE_BIN       — path or command name (default: `claude`)
 *   CLAUDE_CODE_ARGS      — optional extra CLI args (space-separated; no shell)
 *   ANTHROPIC_API_KEY     — only if the installed CLI requires it (never invent)
 *
 * Session resume: BotSession.runtimeSessionId stores the Claude `--session-id`
 * (or equivalent) across taobot restarts for the same bot+room.
 *
 * When the CLI is missing, this is a scaffold + smoke documents an honest skip.
 */
export interface ClaudeCodeRuntimeOptions {
  bin?: string;
  extraArgs?: string[];
  /** Injected for tests — override PATH probe. */
  cliAvailable?: boolean;
}

export function resolveClaudeBin(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CODE_BIN?.trim() || 'claude';
}

export function resolveClaudeExtraArgs(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.CLAUDE_CODE_ARGS?.trim();
  if (!raw) return [];
  return raw.split(/\s+/).filter(Boolean);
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

export function createClaudeCodeRuntime(
  options: ClaudeCodeRuntimeOptions = {},
): RuntimeAdapter {
  const bin = options.bin ?? resolveClaudeBin();
  const extraArgs = options.extraArgs ?? resolveClaudeExtraArgs();
  const available = options.cliAvailable ?? isClaudeCliAvailable(bin);

  return {
    id: 'claude-code',
    displayName: 'Claude Code',
    available,
    ...(!available
      ? {
          unavailableReason: `Claude Code CLI not found (looked for \`${bin}\` on PATH). Install CLI or set CLAUDE_CODE_BIN.`,
        }
      : {}),

    async handle(ctx: RuntimeContext): Promise<RuntimeResult> {
      if (!available) {
        return {
          events: [
            {
              kind: 'status',
              summary: 'Claude Code CLI unavailable',
              data: { bin, requiredEnv: ['CLAUDE_CODE_BIN?', 'CLAUDE_CODE_ARGS?', 'ANTHROPIC_API_KEY?'] },
            },
            {
              kind: 'failed',
              summary: 'Claude Code stub — CLI missing',
            },
          ],
          reply: {
            text: `${ctx.botName}: Claude Code CLI is not available in this environment — adapter scaffolded; smoke should skip live Claude proof.`,
          },
          sessionPatch: {
            lastSeenMessageId: ctx.message.id,
          },
        };
      }

      const priorSession = ctx.session.runtimeSessionId;
      const sessionId = priorSession ?? `chatao-${ctx.botId}-${ctx.message.roomId}`;

      const events: RuntimeResult['events'] = [
        {
          kind: 'thinking',
          summary: priorSession
            ? 'Resuming Claude Code session'
            : 'Starting Claude Code session',
          data: { runtimeSessionId: sessionId, resumed: Boolean(priorSession) },
        },
      ];

      try {
        const dutyText = ctx.duty?.trim() || 'No standing duty is set on the server.';
        const prompt = [
          'You are a bot in a multi-agent chatroom (Chatao).',
          'STANDING DUTY (already assigned and authoritative):',
          dutyText,
          'Reply with a short public chat message only — no markdown fences.',
          `Room message from ${ctx.message.sender.displayName ?? ctx.message.sender.id}:`,
          ctx.message.text,
        ].join('\n');

        // Prefer non-interactive print mode. Flags may vary by CLI version;
        // CLAUDE_CODE_ARGS can override/extend. `--verbose` surfaces CLI errors
        // (and is required when callers pass stream-json via CLAUDE_CODE_ARGS).
        const args = [
          ...extraArgs,
          '--print',
          '--verbose',
          '--session-id',
          sessionId,
          prompt,
        ];

        const output = await runCli(bin, args, 600_000);
        events.push({
          kind: 'completed',
          summary: 'Claude Code turn finished',
          data: { runtimeSessionId: sessionId, bytes: output.length },
        });

        const text = output.trim() || `${ctx.botName}: (empty Claude Code response)`;
        return {
          events,
          reply: { text: text.startsWith(ctx.botName) ? text : `${ctx.botName}: ${text}` },
          sessionPatch: {
            lastSeenMessageId: ctx.message.id,
            runtimeSessionId: sessionId,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        events.push({
          kind: 'failed',
          summary: 'Claude Code CLI failed',
          data: { error: message.slice(0, 500) },
        });
        return {
          events,
          reply: {
            text: `${ctx.botName}: Claude Code CLI error — ${message.slice(0, 200)}`,
          },
          sessionPatch: {
            lastSeenMessageId: ctx.message.id,
            // Keep prior session id if any so a later restart can still resume.
            ...(priorSession ? { runtimeSessionId: priorSession } : { runtimeSessionId: sessionId }),
          },
        };
      }
    },
  };
}

function runCli(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Claude Code CLI timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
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
