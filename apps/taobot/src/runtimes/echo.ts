import type { MessageMention, RoomMessage } from '@chatao/protocol';
import type { RuntimeAdapter, RuntimeContext, RuntimeResult } from './types.js';

/**
 * Public reply body. Acknowledge + echo trimmed source text.
 */
export function buildEchoReply(message: RoomMessage, botName: string): string {
  const from = message.sender.displayName ?? message.sender.id;
  const trimmed = message.text.length > 400 ? `${message.text.slice(0, 400)}…` : message.text;
  return `${botName}: Envelope looks valid — hi ${from}, you said: ${trimmed}`;
}

/**
 * Echo Runtime — protocol test double.
 *
 * Publishes brief thinking/completed on the Runtime Event stream, then a public
 * Room Message reply. Updates lastSeenMessageId on the BotSession.
 */
export function createEchoRuntime(): RuntimeAdapter {
  return {
    id: 'echo',
    displayName: 'Echo',
    available: true,

    async handle(ctx: RuntimeContext): Promise<RuntimeResult> {
      const replyText = buildEchoReply(ctx.message, ctx.botName);
      const mentions: MessageMention[] | undefined =
        ctx.message.sender.kind === 'user' || ctx.message.sender.kind === 'bot'
          ? [
              {
                id: ctx.message.sender.id,
                kind: ctx.message.sender.kind,
                ...(ctx.message.sender.displayName
                  ? { displayName: ctx.message.sender.displayName }
                  : {}),
              },
            ]
          : undefined;

      return {
        events: [
          {
            kind: 'thinking',
            summary: 'Echo validating envelope',
            data: { sourceMessageId: ctx.message.id },
          },
          {
            kind: 'completed',
            summary: 'Echo reply ready',
            data: { sourceMessageId: ctx.message.id },
          },
        ],
        reply: {
          text: replyText,
          ...(mentions ? { mentions } : {}),
        },
        sessionPatch: {
          lastSeenMessageId: ctx.message.id,
        },
      };
    },
  };
}
