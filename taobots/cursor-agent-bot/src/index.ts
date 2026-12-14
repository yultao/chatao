/**
 * Cursor Agent bot — Protocol via @chatao/sdk only.
 *
 * Spawns Cursor CLI (`agent` / `cursor-agent`) for @mentions:
 *   agent -p "<prompt>" --output-format stream-json|json [--resume <chatId>] …
 *
 * Stream frames → event.publish; final text → message.send.
 * Cursor chat id is persisted in BotSession.runtimeSessionId.
 *
 * Env (Chatao):
 *   CHATAO_BOT_TOKEN  (required)
 *   CHATAO_ROOM_ID    (optional — durable invite memberships are auto-joined)
 *   CHATAO_WS_URL     (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL        (optional — HTTP origin; derived from WS URL if unset)
 *   CHATAO_BOT_NAME   (optional, default CursorAgent)
 *   CHATAO_BOT_ROLE   (optional, default cursor-agent)
 *   CHATAO_BOT_DESCRIPTION (optional)
 *   CHATAO_BOT_CAPABILITIES (optional, comma-separated)
 *
 * Env (Cursor CLI):
 *   CURSOR_AGENT_BIN / PATH (`agent` or `cursor-agent`)
 *   CURSOR_WORKDIR / CHATAO_WORKDIR (workspace; default cwd)
 *   CURSOR_MODEL      → --model
 *   CURSOR_FORCE=1    → --force
 *   CURSOR_YOLO=1     → --yolo (also implies force)
 *   CURSOR_TRUST      (default 1) → --trust
 *   CURSOR_WORKTREE   (1 → --worktree; or name → --worktree <name>)
 *   CURSOR_OUTPUT_FORMAT  json | stream-json (default stream-json)
 *   CURSOR_STREAM_PARTIAL (default 1 with stream-json) → --stream-partial-output
 *   CURSOR_TIMEOUT_MS (default 600000)
 *   CURSOR_EXTRA_ARGS space-separated extra CLI args
 *   CHATAO_BOT_AUTO_ACT — mention|always (default mention). Room policy can override.
 */
import type { MessageNewPayload } from '@chatao/protocol';
import {
  ChataoBot,
  getBotSession,
  httpUrlFromWsUrl,
  isReplyAlreadySent,
  resolveBotAutoActFromEnv,
  shouldAutoAct,
  upsertBotSession,
} from '@chatao/sdk';
import {
  createCursorChat,
  isCursorCliAvailable,
  loadCursorCliConfig,
  runCursorAgent,
} from './cli.js';
import { SerialQueue } from './queue.js';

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
const httpUrl =
  process.env.CHATAO_URL?.replace(/\/$/, '') || httpUrlFromWsUrl(wsUrl);
const botToken = requireEnv('CHATAO_BOT_TOKEN');
const roomId = process.env.CHATAO_ROOM_ID?.trim() || undefined;
const botName = process.env.CHATAO_BOT_NAME?.trim() || 'CursorAgent';
const botRole = process.env.CHATAO_BOT_ROLE?.trim() || 'cursor-agent';
const botDescription =
  process.env.CHATAO_BOT_DESCRIPTION?.trim() ||
  'Cursor Agent CLI bot — runs agent -p; may @mention peer bots from the room roster';
const capabilities = parseCapabilities(process.env.CHATAO_BOT_CAPABILITIES, [
  'cursor',
  'agent',
]);

const cli = loadCursorCliConfig();
const workQueue = new SerialQueue();

if (!isCursorCliAvailable(cli.bin)) {
  console.warn(
    `[cursor-agent-bot] Cursor CLI not found (bin=${cli.bin}). Install agent/cursor-agent or set CURSOR_AGENT_BIN. Bot will reply with an unavailable message.`,
  );
}

const botAutoAct = resolveBotAutoActFromEnv(process.env);

const bot = new ChataoBot({
  wsUrl,
  httpUrl,
  botToken,
  botName,
  botRole,
  botDescription,
  capabilities,
  autoAct: botAutoAct,
  runtime: {
    implementation: 'cursor-agent',
    ...(cli.model ? { model: cli.model } : {}),
    params: {
      outputFormat: cli.outputFormat,
      streamPartial: cli.streamPartial,
      force: cli.force,
      yolo: cli.yolo,
      trust: cli.trust,
    },
  },
  ...(roomId ? { roomIds: [roomId] } : {}),
});

const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;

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
      console.log(`[cursor-agent-bot] skip auto-act reason=${decision.reason}`);
    }
    return;
  }

  const taskId = message.correlationId ?? message.id;
  const correlationId = taskId;

  await workQueue.run(cli.workdir, async () => {
    try {
      if (!isCursorCliAvailable(cli.bin)) {
        const text = `${bot.getDisplayName()}: Cursor CLI is not available (looked for \`${cli.bin}\`). Install the CLI or set CURSOR_AGENT_BIN.`;
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'failed',
          summary: 'Cursor CLI missing',
          taskId,
          correlationId,
          data: { bin: cli.bin },
        });
        await bot.sendMessageAndWait({
          roomId: message.roomId,
          text,
          replyToMessageId: message.id,
          correlationId,
        });
        await upsertBotSession(httpUrl, botToken, message.roomId, {
          lastSeenMessageId: message.id,
        });
        return;
      }

      const prior = await getBotSession(httpUrl, botToken, message.roomId);
      let chatId = prior?.runtimeSessionId;
      let createdChat = false;
      if (!chatId) {
        chatId = createCursorChat(cli);
        createdChat = true;
        await upsertBotSession(httpUrl, botToken, message.roomId, {
          runtimeSessionId: chatId,
        });
      }

      bot.publishEvent({
        roomId: message.roomId,
        kind: 'thinking',
        summary: createdChat
          ? 'Starting Cursor Agent session'
          : 'Resuming Cursor Agent session',
        taskId,
        correlationId,
        data: {
          stream: true,
          runtimeSessionId: chatId,
          resumed: !createdChat,
          model: cli.model ?? null,
          workdir: cli.workdir,
        },
      });

      // A resumed chat already carries the turns this bot acted on, so
      // seed the room transcript only into a fresh chat; repeating it
      // every turn would compound inside the resumed context.
      const prompt = [
        bot.buildRoomCollaborationPrompt(message.roomId),
        ...(createdChat
          ? [
              bot.buildRoomTranscriptPrompt(message.roomId, {
                latestMessageId: message.id,
                excludeLatest: true,
              }),
            ]
          : []),
        'Reply with a short public chat message only — no markdown fences.',
        `Latest message from ${message.sender.displayName ?? message.sender.id} (${message.sender.kind}):`,
        message.text,
      ].join('\n\n');

      let finalText = '';
      let lastPublishAt = 0;
      let lastPublishedLen = 0;

      const result = await runCursorAgent({
        cfg: cli,
        prompt,
        chatId,
        onPartial: (ev) => {
          if (ev.chatId) chatId = ev.chatId;
          finalText = ev.text;
          if (ev.done) return;

          const now = Date.now();
          const grew = finalText.length - lastPublishedLen;
          if (grew < STATUS_MIN_CHARS && now - lastPublishAt < STATUS_MIN_INTERVAL_MS) {
            return;
          }
          lastPublishAt = now;
          lastPublishedLen = finalText.length;

          bot.publishEvent({
            roomId: message.roomId,
            kind: 'status',
            summary:
              finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText || '…',
            taskId,
            correlationId,
            data: {
              stream: true,
              stream_delta: ev.delta,
              text: finalText,
              runtimeSessionId: chatId,
            },
          });
        },
      });

      if (result.chatId) chatId = result.chatId;
      finalText = result.text || finalText;

      const trimmed = finalText.trim();
      // Duty may elect silence; also stay silent on empty / whitespace-only output.
      if (!trimmed || /^\[SILENT\]$/i.test(trimmed)) {
        await upsertBotSession(httpUrl, botToken, message.roomId, {
          runtimeSessionId: chatId,
          lastSeenMessageId: message.id,
        });
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'completed',
          summary: trimmed
            ? 'Stayed silent (duty: nothing to add)'
            : 'Stayed silent (empty Cursor Agent response)',
          taskId,
          correlationId,
          data: {
            silent: true,
            runtimeSessionId: chatId,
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

      await upsertBotSession(httpUrl, botToken, message.roomId, {
        runtimeSessionId: chatId,
        lastSeenMessageId: message.id,
      });

      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: `Replied ${acked.id}`,
        taskId,
        correlationId,
        data: {
          chars: reply.length,
          runtimeSessionId: chatId,
          model: cli.model ?? null,
        },
      });
    } catch (err) {
      if (isReplyAlreadySent(err)) return;
      console.error('[cursor-agent-bot] turn failed', err);
      try {
        bot.publishEvent({
          roomId: message.roomId,
          kind: 'failed',
          summary: err instanceof Error ? err.message : String(err),
          data: { code: 'cursor_cli_failed' },
          taskId,
          correlationId,
        });
      } catch {
        // ignore
      }
      try {
        await upsertBotSession(httpUrl, botToken, message.roomId, {
          lastSeenMessageId: message.id,
        });
      } catch {
        // ignore
      }
    }
  });
});

bot.on('error', (payload) => {
  console.error('[cursor-agent-bot] protocol error', payload.code, payload.message);
});

bot.start();
await bot.waitUntilConnected();
const rooms = bot.getDesiredRooms();
if (rooms.length === 0) {
  console.warn(
    '[cursor-agent-bot] No durable memberships and no CHATAO_ROOM_ID — invite the bot into a room or set CHATAO_ROOM_ID',
  );
}
console.log(
  `[cursor-agent-bot] online as ${bot.getDisplayName()} (${bot.getBotId()}) role=${bot.getBotRole()} bin=${cli.bin} workdir=${cli.workdir} model=${cli.model ?? '(default)'} rooms=${rooms.join(',') || '(none)'}`,
);
