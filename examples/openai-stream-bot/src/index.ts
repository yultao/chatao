/**
 * OpenAI streaming bot — Protocol via @chatao/sdk only.
 *
 * On auto-act (mention / room open / continuity): stream Chat Completions
 * (stream: true), publish incremental Runtime Events (`thinking` / `status`
 * with stream data), then one durable `message.send` of the full reply.
 *
 * Standing duty comes from (first match wins):
 *   1. NOTES.md or CLAUDE.md under CHATAO_WORKDIR
 *   2. CHATAO_BOT_DESCRIPTION
 * That text is the primary system instruction so the model does not need the
 * user to re-explain the job each turn.
 *
 * Env:
 *   CHATAO_BOT_TOKEN  (required)
 *   CHATAO_ROOM_ID    (optional — durable invite memberships are auto-joined)
 *   CHATAO_WS_URL     (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL        (optional — HTTP origin; derived from WS URL if unset)
 *   CHATAO_WORKDIR    (optional — load NOTES.md / CLAUDE.md duty text)
 *   CHATAO_BOT_NAME   (optional, default OpenAiStream)
 *   CHATAO_BOT_ROLE   (optional, default openai-stream)
 *   CHATAO_BOT_DESCRIPTION (optional)
 *   CHATAO_BOT_CAPABILITIES (optional, comma-separated)
 *   OPENAI_API_KEY    (optional; default Ollama uses placeholder `ollama`)
 *   OPENAI_BASE_URL   (optional, default http://127.0.0.1:11434/v1)
 *   OPENAI_MODEL      (optional, default qwen3)
 *   OPENAI_MOCK=1     (force offline mock; overrides live Ollama/OpenAI)
 *   CHATAO_BOT_AUTO_ACT / CHATAO_AUTO_ACT (optional: mention|always|never — default mention + continuity)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MessageNewPayload } from '@chatao/protocol';
import {
  ChataoBot,
  parseRoomAutoActPolicy,
  resolveBotAutoActFromEnv,
  shouldAutoAct,
} from '@chatao/sdk';
import { createOpenAiStreamer } from './stream.js';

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

/** Prefer workdir NOTES.md / CLAUDE.md so seed bots carry a standing duty. */
function loadDutyFromWorkdir(workdir: string | undefined): string | undefined {
  if (!workdir?.trim()) return undefined;
  for (const name of ['NOTES.md', 'CLAUDE.md'] as const) {
    try {
      const text = readFileSync(join(workdir, name), 'utf8').trim();
      if (text) return text;
    } catch {
      // missing file — try next
    }
  }
  return undefined;
}

const wsUrl =
  process.env.CHATAO_WS_URL?.replace(/\/$/, '') ?? 'ws://127.0.0.1:8787/ws';
const httpUrl = process.env.CHATAO_URL?.replace(/\/$/, '');
const workdir = process.env.CHATAO_WORKDIR?.trim() || undefined;
const botToken = requireEnv('CHATAO_BOT_TOKEN');
const roomId = process.env.CHATAO_ROOM_ID?.trim() || undefined;
const botName = process.env.CHATAO_BOT_NAME?.trim() || 'OpenAiStream';
const botRole = process.env.CHATAO_BOT_ROLE?.trim() || 'openai-stream';
const botDescription =
  process.env.CHATAO_BOT_DESCRIPTION?.trim() ||
  'OpenAI streaming bot — answers with Chat Completions; may @mention peer bots from the room roster';
const dutyText = loadDutyFromWorkdir(workdir) ?? botDescription;
const capabilities = parseCapabilities(process.env.CHATAO_BOT_CAPABILITIES, [
  'openai',
  'stream',
]);

const { stream: completionStream, mode, model } = createOpenAiStreamer();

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
  ...(roomId ? { roomIds: [roomId] } : {}),
});

/** Throttle status publishes so we do not flood the event stream. */
const STATUS_MIN_INTERVAL_MS = 80;
const STATUS_MIN_CHARS = 12;

/** Protocol: at most one in-flight auto-act task per bot per room. */
const inFlightRooms = new Set<string>();

bot.on('messageNew', async (_envelope, payload: MessageNewPayload) => {
  const botId = bot.getBotId();
  if (!botId) return;

  const { message, collaborationDepth, autoActContext } = payload;
  const roomSettings = bot.roomContext.getRoomAutoAct(message.roomId);
  const continuity = payload.autoActContinuity ?? roomSettings?.autoActContinuity;
  const decision = shouldAutoAct({
    botId,
    sender: message.sender,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    botAutoAct,
    roomPolicy:
      payload.roomAutoActPolicy ??
      roomSettings?.autoActPolicy ??
      parseRoomAutoActPolicy(process.env.CHATAO_ROOM_AUTO_ACT_POLICY),
    ...(continuity !== undefined ? { autoActContinuity: continuity } : {}),
    ...(autoActContext ? { autoActContext } : {}),
    hasInFlightTaskInRoom: inFlightRooms.has(message.roomId),
  });
  if (!decision.act) {
    if (process.env.CHATAO_DEBUG === '1') {
      console.log(`[openai-stream-bot] skip auto-act reason=${decision.reason}`);
    }
    return;
  }

  // Double-check: another turn may have claimed the room between decision and now.
  if (inFlightRooms.has(message.roomId)) {
    if (process.env.CHATAO_DEBUG === '1') {
      console.log('[openai-stream-bot] skip auto-act reason=in_flight_limit');
    }
    return;
  }
  inFlightRooms.add(message.roomId);

  const taskId = message.correlationId ?? message.id;
  const correlationId = taskId;

  try {
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'thinking',
      summary: mode === 'mock' ? 'Mock streaming…' : `Streaming (${model})…`,
      taskId,
      correlationId,
      data: { stream: true, mode, model },
    });

    let finalText = '';
    let lastPublishAt = 0;
    let lastPublishedLen = 0;

    const systemPrompt = bot.buildRoomCollaborationPrompt(message.roomId, {
      instruction: [
        `You are ${botName} (role: ${botRole}) in a Chatao room.`,
        dutyText,
        'Apply your standing duty to the latest human (non-bot) message text.',
        'Do not ask the user to explain your job — perform it and reply with the result.',
      ].join('\n\n'),
    });

    for await (const chunk of completionStream({
      userText: message.text,
      systemPrompt,
    })) {
      finalText = chunk.text;
      if (chunk.done) break;

      const now = Date.now();
      const grew = finalText.length - lastPublishedLen;
      if (grew < STATUS_MIN_CHARS && now - lastPublishAt < STATUS_MIN_INTERVAL_MS) {
        continue;
      }
      lastPublishAt = now;
      lastPublishedLen = finalText.length;

      // MVP stream channel: status events with accumulating text (same taskId).
      // Clients can show live chrome from summary / data.text.
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'status',
        summary: finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText,
        taskId,
        correlationId,
        data: {
          stream: true,
          stream_delta: chunk.delta,
          text: finalText,
          mode,
        },
      });
    }

    const reply =
      finalText.trim() ||
      `${bot.getDisplayName()}: (empty model response)`;

    const acked = await bot.sendMessageAndWait({
      roomId: message.roomId,
      text: reply,
      replyToMessageId: message.id,
      correlationId,
    });

    bot.publishEvent({
      roomId: message.roomId,
      kind: 'completed',
      summary: `Replied ${acked.id}`,
      taskId,
      correlationId,
      data: { chars: reply.length, mode, model },
    });
  } catch (err) {
    console.error('[openai-stream-bot] turn failed', err);
    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'failed',
        summary: err instanceof Error ? err.message : String(err),
        data: { code: 'stream_failed' },
        taskId,
        correlationId,
      });
    } catch {
      // ignore
    }
  } finally {
    inFlightRooms.delete(message.roomId);
  }
});

bot.on('error', (payload) => {
  console.error('[openai-stream-bot] protocol error', payload.code, payload.message);
});

bot.start();
await bot.waitUntilConnected();
const rooms = bot.getDesiredRooms();
if (rooms.length === 0) {
  console.warn(
    '[openai-stream-bot] No durable memberships and no CHATAO_ROOM_ID — invite the bot into a room or set CHATAO_ROOM_ID',
  );
}
console.log(
  `[openai-stream-bot] online as ${bot.getDisplayName()} (${bot.getBotId()}) role=${bot.getBotRole()} mode=${mode} model=${model} rooms=${rooms.join(',') || '(none)'} dutyChars=${dutyText.length} workdir=${workdir ?? '(none)'}`,
);
