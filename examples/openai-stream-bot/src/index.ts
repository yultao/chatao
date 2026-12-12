/**
 * OpenAI streaming bot — Protocol via @chatao/sdk only.
 *
 * On auto-act (mention / room open / continuity): stream Chat Completions
 * (stream: true), publish incremental Runtime Events (`thinking` / `status`
 * with stream data), then one durable `message.send` of the full reply.
 *
 * Standing duty comes from `CHATAO_BOT_DESCRIPTION` (short default if unset).
 * That text is the primary system instruction so the model does not need the
 * user to re-explain the job each turn. Bot runtime does not read duty files.
 *
 * Env:
 *   CHATAO_BOT_TOKEN  (required)
 *   CHATAO_ROOM_ID    (optional — durable invite memberships are auto-joined)
 *   CHATAO_WS_URL     (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL        (optional — HTTP origin; derived from WS URL if unset)
 *   CHATAO_BOT_NAME   (optional, default OpenAiStream)
 *   CHATAO_BOT_ROLE   (optional, default openai-stream)
 *   CHATAO_BOT_DESCRIPTION (optional — standing duty; short default if unset).
 *     A `SEQUENTIAL_NEXT:` line (Chain duties) is stripped before register and
 *     limits that bot's reply to one next-peer @mention. Other rooms omit it.
 *   CHATAO_BOT_CAPABILITIES (optional, comma-separated)
 *   OPENAI_API_KEY    (optional; default Ollama uses placeholder `ollama`)
 *   OPENAI_BASE_URL   (optional, default http://127.0.0.1:11434/v1)
 *   OPENAI_MODEL      (optional, default qwen3)
 *   OPENAI_MOCK=1     (force offline mock; overrides live Ollama/OpenAI)
 *   CHATAO_BOT_AUTO_ACT (optional: mention|always — default mention + continuity)
 */
import type { MessageNewPayload } from '@chatao/protocol';
import {
  ChataoBot,
  resolveBotAutoActFromEnv,
  shouldAutoAct,
} from '@chatao/sdk';
import {
  parseSequentialHandoff,
  prepareSequentialReply,
  stripSequentialHandoffMarker,
  type SequentialHandoff,
} from './handoff.js';
import { createOpenAiStreamer, resolveOpenAiConfig } from './stream.js';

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
const botName = process.env.CHATAO_BOT_NAME?.trim() || 'OpenAiStream';
const botRole = process.env.CHATAO_BOT_ROLE?.trim() || 'openai-stream';
const rawBotDescription =
  process.env.CHATAO_BOT_DESCRIPTION?.trim() ||
  'OpenAI streaming bot — answers with Chat Completions; may @mention peer bots from the room roster';
const sequentialHandoff = parseSequentialHandoff(rawBotDescription);
const botDescription = sequentialHandoff
  ? stripSequentialHandoffMarker(rawBotDescription)
  : rawBotDescription;

function sequentialPromptOptions(handoff: SequentialHandoff | null): {
  includeDescriptions?: false;
  rosterPreamble?: string;
  extra?: string;
} {
  if (!handoff) return {};
  const nextName = handoff.allowDisplayNames[0];
  return {
    includeDescriptions: false,
    rosterPreamble:
      'Room roster (sequential chain — copy at most the one next-stage token; do not copy any other line):',
    extra: nextName
      ? `Handoff rule: one public message. End it by copying only the roster token for ${nextName}. Do not name or copy any other peer. Do not send a second message.`
      : 'Handoff rule: one public message for the human. Do not copy any roster token. Do not send a second message.',
  };
}
const capabilities = parseCapabilities(process.env.CHATAO_BOT_CAPABILITIES, [
  'openai',
  'stream',
]);

const { stream: completionStream, mode, model } = createOpenAiStreamer();
const openAiCfg = resolveOpenAiConfig();
const runtimeProvider =
  mode === 'mock' ? 'mock' : openAiCfg.usingOllamaDefault ? 'ollama' : 'openai';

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
    implementation: 'openai',
    model,
    provider: runtimeProvider,
    params: { mode },
  },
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
    text: message.text,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    botAutoAct,
    roomPolicy: payload.roomAutoActPolicy ?? roomSettings?.autoActPolicy ?? 'default',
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

    // Standing duty = CHATAO_BOT_DESCRIPTION only (bot/bootstrap sets it).
    const dutyText = botDescription;
    const systemPrompt = bot.buildRoomCollaborationPrompt(message.roomId, {
      instruction: [
        `You are ${botName} (role: ${botRole}) in a Chatao room.`,
        'STANDING DUTY (already assigned and authoritative):',
        dutyText,
        'On this auto-act turn you MUST perform that standing duty against the latest human (non-bot) message text and reply in the duty’s required shape.',
        'Forbidden: asking what your job is, asking for role clarification, confirming whether to proceed, or any other meta question about your role.',
        'Required: produce the duty output now — never wait for the user to remind you of your duty.',
        'If the duty says stay silent / nothing to add, reply with exactly: [SILENT] (no other text).',
        'Never post whitespace-only replies. Never write instructions about blank/empty lines as the message body.',
      ].join('\n\n'),
      ...sequentialPromptOptions(sequentialHandoff),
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

    let reply = finalText.trim();
    // Chain only: one message, and mentions[] may name only the next peer.
    // English / Hub leave the model text untouched.
    if (sequentialHandoff) {
      reply = prepareSequentialReply({
        text: reply,
        members: bot.getRoomMembers(message.roomId),
        allowDisplayNames: sequentialHandoff.allowDisplayNames,
      });
    }
    // Duty may elect silence after protocol wake (e.g. nothing new to add).
    // Also stay silent on empty / whitespace-only model output — do not post a
    // literal empty-line or “(empty model response)” chat message.
    if (!reply || /^\[SILENT\]$/i.test(reply)) {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: reply
          ? 'Stayed silent (duty: nothing to add)'
          : 'Stayed silent (empty model response)',
        taskId,
        correlationId,
        data: { silent: true, mode, model },
      });
      return;
    }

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
  `[openai-stream-bot] online as ${bot.getDisplayName()} (${bot.getBotId()}) role=${bot.getBotRole()} mode=${mode} model=${model} rooms=${rooms.join(',') || '(none)'} dutyChars=${botDescription.length}`,
);
