/**
 * Claude bot reply. Standing duty comes from startBot or the server row.
 * CLI path, workdir, timeout, and tools stay in CLAUDE_*.
 * ANTHROPIC_* values are explicit configuration: nothing is defaulted.
 * A live run needs a stored Claude Code login or an explicit env
 * credential, else startup fails naming what to set.
 */
import type { BotRuntimeIdentity } from '@chatao/protocol';
import type { BotTurn } from '@chatao/sdk';
import { getBotSession, upsertBotSession } from '@chatao/sdk';
import {
  createClaudeRunner,
  hasStoredClaudeLogin,
  resolveDangerouslySkipPermissions,
} from './cli.js';

/** Standing duty this bot follows. Empty uses the server duty. */
export const duty = 'You are a Claude Code bot in a Chatao room. Reply briefly to the latest message.';

const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;
const runtimeSessions = new Map<string, string>();
let cachedRunner: ReturnType<typeof createClaudeRunner> | undefined;
let loggedRuntime = false;

function runner() {
  if (!cachedRunner) cachedRunner = createClaudeRunner();
  if (!loggedRuntime) {
    loggedRuntime = true;
    if (resolveDangerouslySkipPermissions()) {
      console.warn(
        '[claude-code-bot] CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS is set — tool permission prompts are bypassed. Use only in an isolated sandbox.',
      );
    }
  }
  return cachedRunner;
}

function envValueSet(env: NodeJS.ProcessEnv, name: string): boolean {
  return Boolean(env[name]?.trim());
}

function claudeCredentialLabel(env: NodeJS.ProcessEnv): string {
  if (envValueSet(env, 'ANTHROPIC_API_KEY')) return 'ANTHROPIC_API_KEY set';
  if (envValueSet(env, 'ANTHROPIC_AUTH_TOKEN')) return 'ANTHROPIC_AUTH_TOKEN set';
  if (envValueSet(env, 'CLAUDE_CODE_OAUTH_TOKEN')) {
    return 'CLAUDE_CODE_OAUTH_TOKEN set';
  }
  return 'unset';
}

/**
 * Startup line from the explicit ANTHROPIC_* configuration and
 * stored-login detection. Prints set/unset and the credential name.
 * Never prints a key or token.
 */
export function startupLogLine(
  botName: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const storedLogin = hasStoredClaudeLogin(env);
  const effective = { ...env };
  const storedLoginUsed =
    storedLogin &&
    !envValueSet(env, 'ANTHROPIC_API_KEY') &&
    !envValueSet(env, 'ANTHROPIC_AUTH_TOKEN') &&
    !envValueSet(env, 'CLAUDE_CODE_OAUTH_TOKEN');
  const parts = [
    '[claude-code-bot]',
    `name=${JSON.stringify(botName)}`,
    'type=model',
    'runtime="Claude Code"',
    `baseUrl=${JSON.stringify(effective.ANTHROPIC_BASE_URL?.trim() || 'unset')}`,
    `model=${JSON.stringify(effective.ANTHROPIC_MODEL?.trim() || 'unset')}`,
    `credential=${claudeCredentialLabel(effective)}`,
  ];
  if (storedLoginUsed) parts.push('storedLogin=used');
  return parts.join(' ');
}

/** Runtime identity announced on register. Secrets and local paths stay out. */
export function runtime(): BotRuntimeIdentity {
  const active = runner();
  const baseUrl = process.env.ANTHROPIC_BASE_URL?.trim();
  return {
    implementation: 'claude-bot',
    ...(baseUrl ? { baseUrl } : {}),
    ...(active.model ? { model: active.model } : {}),
    params: { mode: active.mode, stream: active.stream },
  };
}

async function loadRuntimeSession(
  httpUrl: string,
  token: string,
  room: string,
): Promise<string | undefined> {
  const cached = runtimeSessions.get(room);
  if (cached) return cached;
  try {
    const session = await getBotSession(httpUrl, token, room);
    const sid = session?.runtimeSessionId?.trim();
    if (sid) {
      runtimeSessions.set(room, sid);
      return sid;
    }
  } catch (err) {
    console.warn('[claude-code-bot] getBotSession failed', err);
  }
  return undefined;
}

async function persistTurn(opts: {
  httpUrl: string;
  token: string;
  roomId: string;
  messageId: string;
  runtimeSessionId?: string;
}): Promise<void> {
  if (opts.runtimeSessionId) {
    runtimeSessions.set(opts.roomId, opts.runtimeSessionId);
  }
  try {
    await upsertBotSession(opts.httpUrl, opts.token, opts.roomId, {
      lastSeenMessageId: opts.messageId,
      ...(opts.runtimeSessionId !== undefined
        ? { runtimeSessionId: opts.runtimeSessionId }
        : {}),
    });
  } catch (err) {
    console.warn('[claude-code-bot] upsertBotSession failed', err);
  }
}

function systemPrompt(turn: BotTurn): string {
  return [
    `You are ${turn.botName} in a Chatao room.`,
    'STANDING DUTY (already assigned and authoritative):',
    turn.duty,
    'On this auto-act turn, follow that standing duty.',
    'Otherwise produce the duty output now — never ask what your job is, ask for role clarification, or wait for a reminder.',
    turn.roster,
  ].join('\n\n');
}

/** When chatao asks this bot to act, call Claude Code and return the reply or stay silent. */
export async function reply(turn: BotTurn): Promise<string> {
  const active = runner();
  const priorSession = await loadRuntimeSession(
    turn.httpUrl,
    turn.token,
    turn.roomId,
  );
  const startSummary = priorSession
    ? `Thinking… (resuming ${active.mode}${active.stream ? ', stream' : ''})`
    : `Thinking… (${active.mode}${active.stream ? ', stream' : ''}${
        active.model ? `, ${active.model}` : ''
      })`;
  turn.progress({
    kind: 'thinking',
    text: startSummary,
    data: {
      mode: active.mode,
      stream: active.stream,
      resumed: Boolean(priorSession),
      thinking: '',
      text: startSummary,
      stream_channel: 'thinking',
      ...(priorSession ? { runtimeSessionId: priorSession } : {}),
    },
  });

  let finalText = '';
  let thinkingText = '';
  let sessionId = priorSession;
  let lastTextPublishAt = 0;
  let lastTextPublishedLen = 0;
  let lastThinkingPublishAt = 0;
  let lastThinkingPublishedLen = 0;
  let lastToolPublished = '';
  const transcript = priorSession ? '' : `\n\n${turn.transcript}`;
  const prompt = `${systemPrompt(turn)}${transcript}\n\nLatest message from ${turn.fromName} (${turn.fromKind}):\n${turn.text}`;

  try {
    for await (const chunk of active.run({
      prompt,
      ...(priorSession ? { resumeSessionId: priorSession } : {}),
    })) {
      if (chunk.sessionId) sessionId = chunk.sessionId;
      finalText = chunk.text;
      thinkingText = chunk.thinking;
      if (chunk.done) break;
      if (!active.stream) continue;
      if (!chunk.channel) continue;
      const now = Date.now();

      if (chunk.channel === 'tool' || (chunk.toolName && !chunk.delta)) {
        const toolName = chunk.toolName?.trim() || 'tool';
        const hint = chunk.statusHint?.trim() || `Running ${toolName}…`;
        if (toolName === lastToolPublished && !chunk.delta) continue;
        lastToolPublished = toolName;
        turn.progress({
          kind: 'tool_call',
          text: hint,
          data: {
            stream: true,
            stream_channel: 'tool',
            tool: toolName,
            text: hint,
            mode: active.mode,
            ...(sessionId ? { runtimeSessionId: sessionId } : {}),
          },
        });
        continue;
      }

      if (chunk.channel === 'thinking') {
        const hint = chunk.statusHint?.trim();
        const body = thinkingText || hint || 'Thinking…';
        const grew = thinkingText.length - lastThinkingPublishedLen;
        if (
          chunk.delta &&
          grew < STATUS_MIN_CHARS &&
          now - lastThinkingPublishAt < STATUS_MIN_INTERVAL_MS
        ) {
          continue;
        }
        if (
          !chunk.delta &&
          !hint &&
          thinkingText.length === lastThinkingPublishedLen &&
          now - lastThinkingPublishAt < STATUS_MIN_INTERVAL_MS
        ) {
          continue;
        }
        lastThinkingPublishAt = now;
        lastThinkingPublishedLen = thinkingText.length;
        turn.progress({
          kind: 'thinking',
          text: thinkingText.length > 160 ? `…${thinkingText.slice(-160)}` : body,
          data: {
            stream: true,
            stream_channel: 'thinking',
            stream_delta: chunk.delta || undefined,
            thinking: thinkingText,
            text: body,
            mode: active.mode,
            ...(sessionId ? { runtimeSessionId: sessionId } : {}),
          },
        });
        continue;
      }

      if (chunk.channel === 'text' && !chunk.delta) {
        const hint = chunk.statusHint?.trim();
        if (!hint) continue;
        if (now - lastTextPublishAt < STATUS_MIN_INTERVAL_MS && finalText) continue;
        lastTextPublishAt = now;
        turn.progress({
          kind: 'status',
          text: finalText || hint,
          data: {
            stream: true,
            stream_channel: 'text',
            text: finalText || hint,
            ...(thinkingText ? { thinking: thinkingText } : {}),
            mode: active.mode,
            ...(sessionId ? { runtimeSessionId: sessionId } : {}),
          },
        });
        continue;
      }

      if (!chunk.delta) continue;
      const grew = finalText.length - lastTextPublishedLen;
      if (grew < STATUS_MIN_CHARS && now - lastTextPublishAt < STATUS_MIN_INTERVAL_MS) {
        continue;
      }
      lastTextPublishAt = now;
      lastTextPublishedLen = finalText.length;
      turn.progress({
        kind: 'status',
        text: finalText || '…',
        data: {
          stream: true,
          stream_channel: 'text',
          stream_delta: chunk.delta,
          text: finalText,
          ...(thinkingText ? { thinking: thinkingText } : {}),
          mode: active.mode,
          ...(sessionId ? { runtimeSessionId: sessionId } : {}),
        },
      });
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await persistTurn({
      httpUrl: turn.httpUrl,
      token: turn.token,
      roomId: turn.roomId,
      messageId: turn.messageId,
      ...(priorSession ? { runtimeSessionId: priorSession } : {}),
    });
    return `${turn.botName}: (claude failed) ${errMsg.slice(0, 400)}`;
  }

  await persistTurn({
    httpUrl: turn.httpUrl,
    token: turn.token,
    roomId: turn.roomId,
    messageId: turn.messageId,
    ...(sessionId ? { runtimeSessionId: sessionId } : {}),
  });
  return finalText;
}
