import {
  MessageTypes,
  type Envelope,
  type MessageMention,
  type MessageNewPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import {
  correlationFor,
  decideAutoAct,
  readCollaborationDepth,
} from './auto-act.js';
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
 * Echo Bot handler (Phase 3).
 *
 * Receives every public `message.new` in joined rooms. Auto-acts only when
 * `shouldAutoAct` / structured mention says so (plus optional text fallback),
 * respecting self-trigger, in-flight (1/bot/room), and collaboration depth.
 *
 * Public `message.send` reply may @mention the sender so a Relay peer can continue.
 */
export function attachEchoBot(client: TaobotClient, options: EchoOptions = {}): void {
  const textFallback = options.textMentionFallback ?? client.config.echoTextMention;
  /** Per-room in-flight flag — ProtocolLimits.maxInFlightTasksPerBotPerRoom = 1. */
  const inFlight = new Set<string>();

  client.on('messageNew', async (envelope, payload) => {
    const message = payload.message;
    const botId = client.getBotId();
    if (!botId) return;

    const decision = decideAutoAct({
      botId,
      message,
      collaborationDepth: readCollaborationDepth(payload),
      hasInFlightTaskInRoom: inFlight.has(message.roomId),
      textMentionFallback: textFallback,
      displayName: client.getDisplayName(),
    });

    if (!decision.act) return;
    if (inFlight.has(message.roomId)) return;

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

      const correlationId = correlationFor(message, envelope.correlationId);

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

/**
 * Public reply body. Acknowledge + echo trimmed source text.
 * Mentions the sender in structured form so Relay can continue the Architecture Review scene.
 */
export function buildEchoReply(message: RoomMessage, botName: string): string {
  const from = message.sender.displayName ?? message.sender.id;
  const trimmed = message.text.length > 400 ? `${message.text.slice(0, 400)}…` : message.text;
  return `${botName}: Envelope looks valid — hi ${from}, you said: ${trimmed}`;
}

/** Type guard helper for tests / smoke. */
export function isMessageNew(
  envelope: Envelope,
): envelope is Envelope<typeof MessageTypes.MessageNew, MessageNewPayload> {
  return envelope.type === MessageTypes.MessageNew;
}
