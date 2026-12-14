/**
 * Claude Code bot — Protocol via @chatao/sdk only.
 *
 * Spawns the local `claude` CLI (non-interactive `-p`), maps stream-json
 * deltas to `event.publish`, then posts the final answer with `message.send`.
 * Claude `session_id` is persisted as BotSession.runtimeSessionId for `-r` resume.
 *
 * Env:
 *   CHATAO_BOT_TOKEN  (required)
 *   CHATAO_ROOM_ID    (optional — durable invite memberships are auto-joined)
 *   CHATAO_WS_URL     (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL        (optional — HTTP origin; derived from WS URL if unset)
 *   CHATAO_BOT_NAME   (optional, default ClaudeCode)
 *   CHATAO_BOT_ROLE   (optional, default claude-code)
 *   CHATAO_BOT_DESCRIPTION (optional)
 *   CHATAO_BOT_CAPABILITIES (optional, comma-separated)
 *   CLAUDE_BIN / CLAUDE_CODE_BIN, CLAUDE_WORKDIR / CHATAO_WORKDIR, CLAUDE_STREAM=1,
 *   CLAUDE_TIMEOUT_MS, CLAUDE_ALLOWED_TOOLS, CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS,
 *   CLAUDE_MOCK=1, CHATAO_CLAUDE_PROVIDER=anthropic|ollama,
 *   CHATAO_CLAUDE_MODEL / CHATAO_CLAUDE_OLLAMA_BASE_URL (ollama), ANTHROPIC_* — see ./cli.ts
 *   CHATAO_BOT_AUTO_ACT — mention|always (default mention). Room policy can override.
 */
import type { MessageNewPayload } from '@chatao/protocol';
import {
  ChataoBot,
  getBotSession,
  isReplyAlreadySent,
  resolveBotAutoActFromEnv,
  shouldAutoAct,
  upsertBotSession,
} from '@chatao/sdk';
import {
  createClaudeRunner,
  resolveClaudeOllamaBaseUrl,
  resolveDangerouslySkipPermissions,
} from './cli.js';

function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is required`);
  return v;
}

function parseCapabilities(raw: string | undefined, fallback: string[]): string[] {
  if (!raw?.trim()) return fallback;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const wsUrl =
  process.env.CHATAO_WS_URL?.replace(/\/$/, '') ?? 'ws://127.0.0.1:8787/ws';
const httpUrl = process.env.CHATAO_URL?.replace(/\/$/, '');
const botToken = requireEnv('CHATAO_BOT_TOKEN');
const roomId = process.env.CHATAO_ROOM_ID?.trim() || undefined;
const botName = process.env.CHATAO_BOT_NAME?.trim() || 'ClaudeCode';
const botRole = process.env.CHATAO_BOT_ROLE?.trim() || 'claude-code';
const botDescription =
  process.env.CHATAO_BOT_DESCRIPTION?.trim() ||
  'Claude Code CLI bot — runs local claude -p; may @mention peer bots from the room roster';
const capabilities = parseCapabilities(process.env.CHATAO_BOT_CAPABILITIES, [
  'claude-code',
  'cli',
]);

const runner = createClaudeRunner();

const botAutoAct = resolveBotAutoActFromEnv(process.env);

const bot = new ChataoBot({
  wsUrl,
  ...(httpUrl ? { httpUrl } : {}),
  botToken,
  botName,
  botRole,
  botDescription,
  capabilities,
  autoAct: botAutoAct,
  runtime: {
    implementation: 'claude-code',
    provider: runner.provider,
    ...(runner.model ? { model: runner.model } : {}),
    params: {
      mode: runner.mode,
      stream: runner.stream,
    },
  },
  ...(roomId ? { roomIds: [roomId] } : {}),
});

/** Throttle status publishes so we do not flood the event stream. */
const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;

/** In-memory cache of Claude session_id per room (seeded from BotSession). */
const runtimeSessions = new Map<string, string>();

async function loadRuntimeSession(room: string): Promise<string | undefined> {
  const cached = runtimeSessions.get(room);
  if (cached) return cached;
  try {
    const session = await getBotSession(bot.config.httpUrl, botToken, room);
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
  roomId: string;
  messageId: string;
  runtimeSessionId?: string;
}): Promise<void> {
  if (opts.runtimeSessionId) {
    runtimeSessions.set(opts.roomId, opts.runtimeSessionId);
  }
  try {
    await upsertBotSession(bot.config.httpUrl, botToken, opts.roomId, {
      lastSeenMessageId: opts.messageId,
      ...(opts.runtimeSessionId !== undefined
        ? { runtimeSessionId: opts.runtimeSessionId }
        : {}),
    });
  } catch (err) {
    console.warn('[claude-code-bot] upsertBotSession failed', err);
  }
}

bot.on('messageNew', async (_envelope, payload: MessageNewPayload) => {
  const botId = bot.getBotId();
  if (!botId) return;

  const { message, collaborationDepth, autoActContext, roomAutoActPolicy } = payload;
  const decision = shouldAutoAct({
    botId,
    sender: message.sender,
    text: message.text,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    botAutoAct,
    ...(roomAutoActPolicy ? { roomPolicy: roomAutoActPolicy } : {}),
    ...(autoActContext ? { autoActContext } : {}),
  });
  if (!decision.act) {
    if (process.env.CHATAO_DEBUG === '1') {
      console.log(`[claude-code-bot] skip auto-act reason=${decision.reason}`);
    }
    return;
  }

  const taskId = message.correlationId ?? message.id;
  const correlationId = taskId;
  const priorSession = await loadRuntimeSession(message.roomId);

  try {
    const startSummary = priorSession
      ? `Thinking… (resuming ${runner.mode}${runner.stream ? ', stream' : ''})`
      : `Thinking… (${runner.mode}${runner.stream ? ', stream' : ''}${
          runner.provider === 'ollama' ? `, ${runner.model ?? 'ollama'}` : ''
        })`;
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'thinking',
      summary: startSummary,
      taskId,
      correlationId,
      data: {
        mode: runner.mode,
        stream: runner.stream,
        provider: runner.provider,
        resumed: Boolean(priorSession),
        // Seed chrome so the teal row always has a body before any model tokens.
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

    // Standing duty = CHATAO_BOT_DESCRIPTION only (bot/bootstrap sets it).
    const dutyText = botDescription;
    const collab = bot.buildRoomCollaborationPrompt(message.roomId, {
      instruction: [
        `You are ${botName} (role: ${botRole}) in a Chatao room.`,
        'STANDING DUTY (already assigned and authoritative):',
        dutyText,
        'On this auto-act turn, follow that standing duty.',
        'If the duty says stay silent / nothing to add, reply with exactly: [SILENT] (no other text).',
        'Otherwise produce the duty output now — never ask what your job is, ask for role clarification, or wait for a reminder.',
        'Other bots in this room have roles and descriptions listed in the room roster.',
        'COLLABORATION PROTOCOL: Do not @ a peer bot unless your duty explicitly calls for a handoff; a room flow may route your reply for you. When your duty does call for one, @mention that bot using the full structured roster token `@Name (id=… kind=bot)` (id + kind required). Peer wake uses structured mentions[], not bare `@Name`. Do not invent collaborators.',
      ].join('\n\n'),
    });
    // A resumed session already carries the turns this bot acted on, so
    // seed the room transcript only into a fresh session; repeating it
    // every turn would compound inside the resumed context.
    const transcript = priorSession
      ? ''
      : `\n\n${bot.buildRoomTranscriptPrompt(message.roomId, {
          latestMessageId: message.id,
          excludeLatest: true,
        })}`;
    const senderName = message.sender.displayName ?? message.sender.id;
    const prompt = `${collab}${transcript}\n\nLatest message from ${senderName} (${message.sender.kind}):\n${message.text}`;

    for await (const chunk of runner.run({
      prompt,
      ...(priorSession ? { resumeSessionId: priorSession } : {}),
    })) {
      if (chunk.sessionId) sessionId = chunk.sessionId;
      // Assistant reply only — never fold thinking into durable chat.
      finalText = chunk.text;
      thinkingText = chunk.thinking;
      if (chunk.done) break;

      if (!runner.stream) continue;
      if (!chunk.channel) continue;

      const now = Date.now();

      // Tool / content_block_start status — no token body required.
      if (chunk.channel === 'tool' || (chunk.toolName && !chunk.delta)) {
        const toolName = chunk.toolName?.trim() || 'tool';
        const hint = chunk.statusHint?.trim() || `Running ${toolName}…`;
        if (toolName === lastToolPublished && !chunk.delta) continue;
        lastToolPublished = toolName;
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'tool_call',
          summary: hint,
          taskId,
          correlationId,
          data: {
            stream: true,
            stream_channel: 'tool',
            tool: toolName,
            text: hint,
            mode: runner.mode,
            ...(sessionId ? { runtimeSessionId: sessionId } : {}),
          },
        });
        continue;
      }

      if (chunk.channel === 'thinking') {
        const hint = chunk.statusHint?.trim();
        const body = thinkingText || hint || 'Thinking…';
        const grew = thinkingText.length - lastThinkingPublishedLen;
        // Allow status-hint-only frames (content_block_start) through once;
        // throttle pure token growth the same as before.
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
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'thinking',
          summary:
            thinkingText.length > 160
              ? `…${thinkingText.slice(-160)}`
              : body,
          taskId,
          correlationId,
          data: {
            stream: true,
            stream_channel: 'thinking',
            stream_delta: chunk.delta || undefined,
            thinking: thinkingText,
            // Client stream chrome also reads data.text — keep a visible body
            // even when the model emits no thinking tokens (common on Ollama).
            text: body,
            mode: runner.mode,
            provider: runner.provider,
            ...(sessionId ? { runtimeSessionId: sessionId } : {}),
          },
        });
        continue;
      }

      if (chunk.channel === 'text' && !chunk.delta) {
        // content_block_start text — optional "Writing…" hint only.
        const hint = chunk.statusHint?.trim();
        if (!hint) continue;
        if (now - lastTextPublishAt < STATUS_MIN_INTERVAL_MS && finalText) continue;
        lastTextPublishAt = now;
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'status',
          summary: hint,
          taskId,
          correlationId,
          data: {
            stream: true,
            stream_channel: 'text',
            text: finalText || hint,
            ...(thinkingText ? { thinking: thinkingText } : {}),
            mode: runner.mode,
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

      bot.publishEvent({
        roomId: message.roomId,
        kind: 'status',
        summary: finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText || '…',
        taskId,
        correlationId,
        data: {
          stream: true,
          stream_channel: 'text',
          stream_delta: chunk.delta,
          text: finalText,
          ...(thinkingText ? { thinking: thinkingText } : {}),
          mode: runner.mode,
          ...(sessionId ? { runtimeSessionId: sessionId } : {}),
        },
      });
    }

    const trimmed = finalText.trim();
    // Duty may elect silence after protocol wake (e.g. nothing new to add).
    // Also stay silent on empty / whitespace-only output — do not post a
    // literal empty-line or “(empty …)” chat message.
    if (!trimmed || /^\[SILENT\]$/i.test(trimmed)) {
      await persistTurn({
        roomId: message.roomId,
        messageId: message.id,
        ...(sessionId ? { runtimeSessionId: sessionId } : {}),
      });
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: trimmed
          ? 'Stayed silent (duty: nothing to add)'
          : 'Stayed silent (empty Claude Code response)',
        taskId,
        correlationId,
        data: {
          silent: true,
          mode: runner.mode,
          stream: runner.stream,
          ...(sessionId ? { runtimeSessionId: sessionId } : {}),
        },
      });
      return;
    }

    const reply = trimmed;

    const acked = await bot.sendMessageAndWait({
      roomId: message.roomId,
      text: reply,
      replyToMessageId: message.id,
      correlationId,
    });

    await persistTurn({
      roomId: message.roomId,
      messageId: message.id,
      ...(sessionId ? { runtimeSessionId: sessionId } : {}),
    });

    bot.publishEvent({
      roomId: message.roomId,
      kind: 'completed',
      summary: `Replied ${acked.id}`,
      taskId,
      correlationId,
      data: {
        chars: reply.length,
        mode: runner.mode,
        stream: runner.stream,
        ...(sessionId ? { runtimeSessionId: sessionId } : {}),
      },
    });
  } catch (err) {
    if (isReplyAlreadySent(err)) return;
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error('[claude-code-bot] turn failed', err);
    try {
      await persistTurn({
        roomId: message.roomId,
        messageId: message.id,
        ...(priorSession ? { runtimeSessionId: priorSession } : {}),
      });
    } catch {
      // ignore
    }
    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'failed',
        summary: errMsg,
        data: { code: 'claude_cli_failed' },
        taskId,
        correlationId,
      });
    } catch {
      // ignore
    }
    // Durable notice so chat is not blank when Runtime Events are easy to miss
    // (common: Ollama down, /login, timeout, non-zero CLI exit).
    try {
      await bot.sendMessageAndWait({
        roomId: message.roomId,
        text: `${bot.getDisplayName()}: (claude failed) ${errMsg.slice(0, 400)}`,
        replyToMessageId: message.id,
        correlationId,
      });
    } catch (sendErr) {
      console.warn('[claude-code-bot] failure notice send failed', sendErr);
    }
  }
});

bot.on('error', (payload) => {
  console.error('[claude-code-bot] protocol error', payload.code, payload.message);
});

if (resolveDangerouslySkipPermissions()) {
  console.warn(
    '[claude-code-bot] CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS is set — tool permission prompts are bypassed. Use only in an isolated sandbox.',
  );
}

if (runner.provider === 'ollama') {
  console.log(
    `[claude-code-bot] provider=ollama base=${resolveClaudeOllamaBaseUrl()} model=${runner.model ?? 'qwen3'}`,
  );
}

bot.start();
await bot.waitUntilConnected();
const rooms = bot.getDesiredRooms();
if (rooms.length === 0) {
  console.warn(
    '[claude-code-bot] No durable memberships and no CHATAO_ROOM_ID — invite the bot into a room or set CHATAO_ROOM_ID',
  );
}
console.log(
  `[claude-code-bot] online as ${bot.getDisplayName()} (${bot.getBotId()}) role=${bot.getBotRole()} mode=${runner.mode} provider=${runner.provider}${runner.model ? ` model=${runner.model}` : ''} stream=${runner.stream} bin=${runner.bin} workdir=${runner.workdir} rooms=${rooms.join(',') || '(none)'} dutyChars=${botDescription.length}`,
);
