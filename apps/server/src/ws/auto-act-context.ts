/**
 * Build `message.new.autoActContext` and update the room's active interlocutor.
 *
 * Room-scoped continuity (complements BotSession product fields; one active bot
 * per human per room so @other-bot switches cleanly). Used only via
 * `shouldAutoAct` + `finalizeMessageNewPayload` — not room/runtime special cases.
 *
 * 1. Snapshot prior active bot for (room, human) → activeBotId on this message.new
 * 2. replyToBotId when reply-to sender is a bot
 * 3. Then update store: human @ → first mentioned; human reply-to bot; bot reply-to human
 */
import { mentionedBotIds, type ActorRef, type MessageMention, type RoomMessage } from '@chatao/protocol';
import {
  getActiveInterlocutor,
  setActiveInterlocutor,
} from '../repos/active-interlocutor.js';
import { getMessageById } from '../repos/messages.js';

export type AutoActContextPayload = {
  replyToBotId?: string;
  activeBotId?: string;
};

export function buildAutoActContextForMessage(message: RoomMessage): AutoActContextPayload {
  const ctx: AutoActContextPayload = {};

  const replyToBotId = resolveReplyToBotId(message.replyToMessageId);
  if (replyToBotId) ctx.replyToBotId = replyToBotId;

  if (message.sender.kind === 'user') {
    const prior = getActiveInterlocutor(message.roomId, message.sender.id);
    if (prior?.bot_id) ctx.activeBotId = prior.bot_id;
  }

  return ctx;
}

/** After persist + context snapshot, update interlocutor state for the next turn. */
export function updateActiveInterlocutorAfterMessage(message: RoomMessage): void {
  if (message.sender.kind === 'user') {
    updateFromHumanMessage(message);
    return;
  }
  if (message.sender.kind === 'bot') {
    updateFromBotMessage(message);
  }
}

function updateFromHumanMessage(message: RoomMessage): void {
  const bots = mentionedBotIds(message.mentions);
  if (bots.length >= 1) {
    setActiveInterlocutor(message.roomId, message.sender.id, bots[0]!);
    return;
  }
  const replyToBotId = resolveReplyToBotId(message.replyToMessageId);
  if (replyToBotId) {
    setActiveInterlocutor(message.roomId, message.sender.id, replyToBotId);
  }
}

function updateFromBotMessage(message: RoomMessage): void {
  if (!message.replyToMessageId) return;
  const parent = getMessageById(message.replyToMessageId);
  if (!parent || parent.sender.kind !== 'user') return;
  setActiveInterlocutor(message.roomId, parent.sender.id, message.sender.id);
}

function resolveReplyToBotId(replyToMessageId: string | undefined): string | undefined {
  if (!replyToMessageId) return undefined;
  const parent = getMessageById(replyToMessageId);
  if (!parent || parent.sender.kind !== 'bot') return undefined;
  return parent.sender.id;
}

/** Test helper: resolve continuity targets the same way as production. */
export function resolveAddressing(opts: {
  roomId: string;
  sender: ActorRef;
  mentions?: readonly MessageMention[];
  replyToMessageId?: string;
}): AutoActContextPayload {
  const fake: RoomMessage = {
    id: 'tmp',
    roomId: opts.roomId,
    sender: opts.sender,
    text: '',
    createdAt: new Date().toISOString(),
    ...(opts.mentions ? { mentions: [...opts.mentions] } : {}),
    ...(opts.replyToMessageId ? { replyToMessageId: opts.replyToMessageId } : {}),
  };
  return buildAutoActContextForMessage(fake);
}
