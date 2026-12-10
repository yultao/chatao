import {
  MessageTypes,
  shouldAutoAct,
  type Envelope,
  type MessageMention,
  type MessageNewPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import type { TaobotClient } from './client.js';

export interface EchoOptions {
  /**
   * Phase 2 smoke convenience: also reply when message text contains `@BotName`
   * (case-insensitive), even without a structured mention.
   * Prefer structured mentions for production / Phase 3+.
   */
  textMentionFallback?: boolean;
}

/**
 * Echo Bot handler.
 *
 * Reply rule (Phase 2):
 * 1. Primary — `shouldAutoAct()` is true (structured `mentions` include this bot,
 *    not self-trigger, not busy). Collaboration chain depth is not tracked yet
 *    beyond the protocol helper default (depth 0); Phase 3 hardens that.
 * 2. Optional smoke — if `textMentionFallback` / `ECHO_TEXT_MENTION=1`, also
 *    reply when `text` contains `@<displayName>` (case-insensitive).
 *
 * Echo posts a public `message.send` in the same room (visible to all WS
 * subscribers). It does **not** implement full Mention auto-act chain limits.
 */
export function attachEchoBot(client: TaobotClient, options: EchoOptions = {}): void {
  const textFallback = options.textMentionFallback ?? client.config.echoTextMention;
  /** Per-room in-flight flag (Phase 2 local; server also enforces event.publish busy). */
  const inFlight = new Set<string>();

  client.on('messageNew', async (_envelope, payload) => {
    const message = payload.message;
    const botId = client.getBotId();
    if (!botId) return;

    // Never act on our own durable messages (also covered by shouldAutoAct).
    if (message.sender.id === botId) return;

    const decision = shouldAutoAct({
      botId,
      sender: message.sender,
      ...(message.mentions ? { mentions: message.mentions } : {}),
      hasInFlightTaskInRoom: inFlight.has(message.roomId),
    });

    const textHit =
      textFallback && mentionsBotInText(message.text, client.getDisplayName());

    if (!decision.act && !textHit) {
      return;
    }
    if (!decision.act && textHit && message.sender.kind === 'bot' && message.sender.id === botId) {
      return;
    }
    if (inFlight.has(message.roomId)) {
      return;
    }

    inFlight.add(message.roomId);
    try {
      const reply = buildEchoReply(message, client.getDisplayName());
      const mentions: MessageMention[] | undefined =
        message.sender.kind === 'user' || message.sender.kind === 'bot'
          ? [
              {
                id: message.sender.id,
                kind: message.sender.kind,
                ...(message.sender.displayName
                  ? { displayName: message.sender.displayName }
                  : {}),
              },
            ]
          : undefined;

      const correlationId =
        _envelope.correlationId ?? message.correlationId ?? message.id;

      client.sendMessage({
        roomId: message.roomId,
        text: reply,
        replyToMessageId: message.id,
        clientMessageId: randomUUID(),
        correlationId,
        ...(mentions ? { mentions } : {}),
      });
    } finally {
      // Echo is synchronous — clear immediately after send.
      inFlight.delete(message.roomId);
    }
  });
}

function mentionsBotInText(text: string, displayName: string): boolean {
  if (!displayName.trim()) return false;
  const needle = `@${displayName}`.toLowerCase();
  return text.toLowerCase().includes(needle);
}

/**
 * Public reply body. Keeps Phase 2 simple: acknowledge + echo trimmed source text.
 */
export function buildEchoReply(message: RoomMessage, botName: string): string {
  const from = message.sender.displayName ?? message.sender.id;
  const trimmed = message.text.length > 400 ? `${message.text.slice(0, 400)}…` : message.text;
  return `${botName}: hi ${from} — you said: ${trimmed}`;
}

/** Type guard helper for tests / smoke. */
export function isMessageNew(
  envelope: Envelope,
): envelope is Envelope<typeof MessageTypes.MessageNew, MessageNewPayload> {
  return envelope.type === MessageTypes.MessageNew;
}
