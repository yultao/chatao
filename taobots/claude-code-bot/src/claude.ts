/**
 * Claude bot duty and model path.
 *
 * Standing duty is the server bots-row description. Claude session resume
 * stays on this model path. CLI path, workdir, timeout, and tools stay in
 * CLAUDE_* / CHATAO_CLAUDE_*.
 */
import type { BotModel, BotTurn } from '@chatao/sdk';
import { getBotSession, upsertBotSession } from '@chatao/sdk';
import {
  createClaudeRunner,
  resolveClaudeOllamaBaseUrl,
  resolveDangerouslySkipPermissions,
} from './cli.js';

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
    if (cachedRunner.provider === 'ollama') {
      console.log(
        `[claude-code-bot] provider=ollama base=${resolveClaudeOllamaBaseUrl()} model=${cachedRunner.model ?? 'qwen3'}`,
      );
    }
  }
  return cachedRunner;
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

/** Use the server standing duty. The SDK calls Claude Code and sends the reply. */
export function duty(turn: BotTurn): string {
  return turn.duty;
}

export const model: BotModel = {
  get runtime() {
    const active = runner();
    return {
      implementation: 'claude-code',
      provider: active.provider,
      ...(active.model ? { model: active.model } : {}),
      params: {
        mode: active.mode,
        stream: active.stream,
      },
    };
  },
  async complete(input) {
    const active = runner();
    const priorSession = await loadRuntimeSession(
      input.httpUrl,
      input.token,
      input.roomId,
    );
    const startSummary = priorSession
      ? `Thinking… (resuming ${active.mode}${active.stream ? ', stream' : ''})`
      : `Thinking… (${active.mode}${active.stream ? ', stream' : ''}${
          active.provider === 'ollama' ? `, ${active.model ?? 'ollama'}` : ''
        })`;
    input.progress({
      kind: 'thinking',
      text: startSummary,
      data: {
        mode: active.mode,
        stream: active.stream,
        provider: active.provider,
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

    const transcript = priorSession ? '' : `\n\n${input.transcript}`;
    const prompt = `${input.system}${transcript}\n\n${input.user}`;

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
          input.progress({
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
          input.progress({
            kind: 'thinking',
            text: thinkingText.length > 160 ? `…${thinkingText.slice(-160)}` : body,
            data: {
              stream: true,
              stream_channel: 'thinking',
              stream_delta: chunk.delta || undefined,
              thinking: thinkingText,
              text: body,
              mode: active.mode,
              provider: active.provider,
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
          input.progress({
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
        input.progress({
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
        httpUrl: input.httpUrl,
        token: input.token,
        roomId: input.roomId,
        messageId: input.messageId,
        ...(priorSession ? { runtimeSessionId: priorSession } : {}),
      });
      return `${input.botName}: (claude failed) ${errMsg.slice(0, 400)}`;
    }

    await persistTurn({
      httpUrl: input.httpUrl,
      token: input.token,
      roomId: input.roomId,
      messageId: input.messageId,
      ...(sessionId ? { runtimeSessionId: sessionId } : {}),
    });
    return finalText;
  },
};
