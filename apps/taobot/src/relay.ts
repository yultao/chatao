import type { ActorRef, MessageMention, RoomMessage } from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import {
  correlationFor,
  decideAutoAct,
  readCollaborationDepth,
} from './auto-act.js';
import type { TaobotClient } from './client.js';

export interface RelayOptions {
  /**
   * Bot id of Echo (or peer) to @mention on human-originated tasks.
   * If omitted, Relay resolves a room member named `echoBotName` after join.
   */
  echoBotId?: string;
  /** Display name used to discover Echo in room members (default `Echo`). */
  echoBotName?: string;
}

/**
 * Relay Bot — Claude-stub stand-in for Phase 3 Architecture Review scene.
 *
 * Flow:
 * 1. Human @Relay → Relay @Echo (ask Echo to validate)
 * 2. Echo replies and @mentions Relay → Relay continues publicly
 *
 * All replies are public `message.send`. Auto-act only when mentioned
 * (self-trigger / in-flight / chain depth via shared gate).
 */
export function attachRelayBot(client: TaobotClient, options: RelayOptions = {}): void {
  const echoBotName = options.echoBotName ?? client.config.peerBotName ?? 'Echo';
  let echoBotId = options.echoBotId ?? client.config.peerBotId ?? null;
  const inFlight = new Set<string>();

  client.on('roomJoined', (info) => {
    if (echoBotId) return;
    const peer = (info.members ?? []).find(
      (m: ActorRef) =>
        m.kind === 'bot' &&
        m.id !== client.getBotId() &&
        (m.displayName?.toLowerCase() === echoBotName.toLowerCase() ||
          m.id.toLowerCase().includes('echo')),
    );
    if (peer) {
      echoBotId = peer.id;
    }
  });

  client.on('messageNew', async (envelope, payload) => {
    const message = payload.message;
    const botId = client.getBotId();
    if (!botId) return;

    // Opportunistically learn Echo id from any bot sender named Echo.
    if (
      !echoBotId &&
      message.sender.kind === 'bot' &&
      message.sender.id !== botId &&
      (message.sender.displayName?.toLowerCase() === echoBotName.toLowerCase() ||
        message.sender.displayName?.toLowerCase() === 'echo')
    ) {
      echoBotId = message.sender.id;
    }

    const decision = decideAutoAct({
      botId,
      message,
      collaborationDepth: readCollaborationDepth(payload),
      hasInFlightTaskInRoom: inFlight.has(message.roomId),
      ...(payload.roomAutoActPolicy ? { roomPolicy: payload.roomAutoActPolicy } : {}),
      ...(payload.autoActContinuity !== undefined
        ? { autoActContinuity: payload.autoActContinuity }
        : {}),
      ...(payload.autoActContext ? { autoActContext: payload.autoActContext } : {}),
    });
    if (!decision.act) return;
    if (inFlight.has(message.roomId)) return;

    inFlight.add(message.roomId);
    try {
      const correlationId = correlationFor(message, envelope.correlationId);

      if (message.sender.kind === 'user') {
        handleHumanMention({
          client,
          message,
          correlationId,
          echoBotId,
          echoBotName,
        });
      } else if (message.sender.kind === 'bot') {
        handleBotRemmention({
          client,
          message,
          correlationId,
        });
      }
    } finally {
      inFlight.delete(message.roomId);
    }
  });
}

function handleHumanMention(opts: {
  client: TaobotClient;
  message: RoomMessage;
  correlationId: string;
  echoBotId: string | null;
  echoBotName: string;
}): void {
  const { client, message, correlationId, echoBotName } = opts;
  const echoBotId = opts.echoBotId ?? client.config.peerBotId ?? null;

  if (!echoBotId) {
    client.sendMessage({
      roomId: message.roomId,
      text: `${client.getDisplayName()}: I need an Echo peer in this room before I can collaborate.`,
      replyToMessageId: message.id,
      clientMessageId: randomUUID(),
      correlationId,
    });
    return;
  }

  const text = `${client.getDisplayName()}: @${echoBotName} please validate this envelope — relayed from ${message.sender.displayName ?? message.sender.id}: ${trimText(message.text)}`;
  const at = text.indexOf(`@${echoBotName}`);
  const mentions: MessageMention[] = [
    {
      id: echoBotId,
      kind: 'bot',
      displayName: echoBotName,
      ...(at >= 0
        ? { range: { start: at, end: at + echoBotName.length + 1 } }
        : {}),
    },
  ];

  client.sendMessage({
    roomId: message.roomId,
    text,
    mentions,
    replyToMessageId: message.id,
    clientMessageId: randomUUID(),
    correlationId,
  });
}

function handleBotRemmention(opts: {
  client: TaobotClient;
  message: RoomMessage;
  correlationId: string;
}): void {
  const { client, message, correlationId } = opts;
  const from = message.sender.displayName ?? message.sender.id;
  // Public continue — do NOT @mention another bot (avoids unbounded Relay↔Echo loops).
  const text = `${client.getDisplayName()}: Thanks ${from} — continuing the Architecture Review with your validation.`;

  client.sendMessage({
    roomId: message.roomId,
    text,
    replyToMessageId: message.id,
    clientMessageId: randomUUID(),
    correlationId,
  });
}

function trimText(text: string, max = 280): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
