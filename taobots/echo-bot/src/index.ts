/**
 * Minimal Echo bot — Protocol via @chatao/sdk only.
 *
 * Env:
 *   CHATAO_BOT_TOKEN  (required)
 *   CHATAO_ROOM_ID    (optional — durable invite memberships are auto-joined)
 *   CHATAO_WS_URL     (optional, default ws://127.0.0.1:8787/ws)
 *   CHATAO_URL        (optional — HTTP origin; derived from WS URL if unset)
 *   CHATAO_BOT_NAME   (optional, default EchoSdk)
 *
 * Role, duty, capabilities, and reply policy are the server bots row.
 * CHATAO_BOT_ROLE / CHATAO_BOT_DESCRIPTION / CHATAO_BOT_CAPABILITIES /
 * CHATAO_BOT_AUTO_ACT are not writers.
 */
import type { MessageNewPayload } from '@chatao/protocol';
import { ChataoBot, isReplyAlreadySent, shouldAutoAct } from '@chatao/sdk';

function requireEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is required`);
  return v;
}

const wsUrl =
  process.env.CHATAO_WS_URL?.replace(/\/$/, '') ?? 'ws://127.0.0.1:8787/ws';
const httpUrl = process.env.CHATAO_URL?.replace(/\/$/, '');
const botToken = requireEnv('CHATAO_BOT_TOKEN');
const roomId = process.env.CHATAO_ROOM_ID?.trim() || undefined;
const botName = process.env.CHATAO_BOT_NAME?.trim() || 'EchoSdk';

const bot = new ChataoBot({
  wsUrl,
  ...(httpUrl ? { httpUrl } : {}),
  botToken,
  botName,
  runtime: { implementation: 'echo' },
  ...(roomId ? { roomIds: [roomId] } : {}),
});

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
    botAutoAct: bot.getAutoAct(),
    ...(roomAutoActPolicy ? { roomPolicy: roomAutoActPolicy } : {}),
    ...(autoActContext ? { autoActContext } : {}),
  });
  if (!decision.act) {
    if (process.env.CHATAO_DEBUG === '1') {
      console.log(`[echo-bot] skip auto-act reason=${decision.reason}`);
    }
    return;
  }

  const text = `Echo: ${message.text}`;
  try {
    bot.acknowledgeWake(message.roomId, message.id);
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'thinking',
      summary: 'Echoing…',
      taskId: message.correlationId ?? message.id,
      correlationId: message.correlationId ?? message.id,
    });
    const acked = await bot.sendMessageAndWait({
      roomId: message.roomId,
      text,
      replyToMessageId: message.id,
      correlationId: message.correlationId ?? message.id,
    });
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'completed',
      summary: `Replied ${acked.id}`,
      taskId: message.correlationId ?? message.id,
      correlationId: message.correlationId ?? message.id,
    });
  } catch (err) {
    if (isReplyAlreadySent(err)) return;
    console.error('[echo-bot] send failed', err);
    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'failed',
        summary: err instanceof Error ? err.message : String(err),
        data: { code: 'send_failed' },
        taskId: message.correlationId ?? message.id,
        correlationId: message.correlationId ?? message.id,
      });
    } catch {
      // ignore
    }
  }
});

bot.on('error', (payload) => {
  console.error('[echo-bot] protocol error', payload.code, payload.message);
});

bot.start();
// Resolves after membership discovery + room.join bootstrap.
await bot.waitUntilConnected();
const rooms = bot.getDesiredRooms();
if (rooms.length === 0) {
  console.warn(
    '[echo-bot] No durable memberships and no CHATAO_ROOM_ID — invite the bot into a room or set CHATAO_ROOM_ID',
  );
}
console.log(
  `[echo-bot] online as ${bot.getDisplayName()} (${bot.getBotId()}) role=${bot.getBotRole()} rooms=${rooms.join(',') || '(none)'}`,
);
