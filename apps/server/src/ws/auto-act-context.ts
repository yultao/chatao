/**
 * Build `message.new.autoActContext` and update the room's active bot for
 * human↔bot continuity.
 *
 * Rules (human-only; peers wake on structured mentions[] only):
 * 1. One active bot per (room, human).
 * 2. Human @bot or reply-to-bot → that bot becomes active (one follow-up granted).
 * 3. Human plain message → advertise prior activeBotId (for the one follow-up),
 *    then clear (hard cap: one follow-up without @).
 * 4. Someone else speaking (another human, or a bot that is not this human's
 *    active bot) → clear that human's active bot.
 * 5. Bot replies do not grant or refresh follow-ups.
 *
 * Snapshot order: read prior active → put on message.new → then update store.
 */
import { mentionedBotIds, type ActorRef, type MessageMention, type RoomMessage } from '@chatao/protocol';
import {
  clearActiveInterlocutor,
  getActiveInterlocutor,
  listActiveInterlocutorsForRoom,
  setActiveInterlocutor,
} from '../repos/active-interlocutor.js';
import { getMessageById } from '../repos/messages.js';

export type AutoActContextPayload = {
  replyToBotId?: string;
  activeBotId?: string;
};

/**
 * Whether this room message should clear another human's active bot.
 * Own-row updates and the active bot speaking do not clear.
 */
export function shouldBreakContinuityForSpeaker(opts: {
  activeUserId: string;
  activeBotId: string;
  senderId: string;
  senderKind: ActorRef['kind'];
}): boolean {
  if (opts.senderKind === 'user' && opts.senderId === opts.activeUserId) {
    return false;
  }
  if (opts.senderKind === 'bot' && opts.senderId === opts.activeBotId) {
    return false;
  }
  return true;
}

/** Next active bot id after a human message, or null to clear. */
export function nextActiveBotAfterHumanMessage(opts: {
  mentionedBotIds: readonly string[];
  replyToBotId?: string;
}): string | null {
  if (opts.mentionedBotIds.length >= 1) return opts.mentionedBotIds[0]!;
  if (opts.replyToBotId) return opts.replyToBotId;
  return null;
}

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

/** After persist + context snapshot, update active-bot state for the next turn. */
export function updateActiveInterlocutorAfterMessage(message: RoomMessage): void {
  clearInterruptedContinuity(message);

  if (message.sender.kind === 'user') {
    updateFromHumanMessage(message);
  }
  // Bot messages never grant continuity — only humans @ / reply-to do.
}

function clearInterruptedContinuity(message: RoomMessage): void {
  for (const row of listActiveInterlocutorsForRoom(message.roomId)) {
    if (
      !shouldBreakContinuityForSpeaker({
        activeUserId: row.user_id,
        activeBotId: row.bot_id,
        senderId: message.sender.id,
        senderKind: message.sender.kind,
      })
    ) {
      continue;
    }
    clearActiveInterlocutor(row.room_id, row.user_id);
  }
}

function updateFromHumanMessage(message: RoomMessage): void {
  const bots = mentionedBotIds(message.mentions);
  const replyToBotId = resolveReplyToBotId(message.replyToMessageId);
  const next = nextActiveBotAfterHumanMessage({
    mentionedBotIds: bots,
    ...(replyToBotId ? { replyToBotId } : {}),
  });
  if (next) {
    setActiveInterlocutor(message.roomId, message.sender.id, next);
    return;
  }
  // Plain message: consume the single follow-up slot.
  clearActiveInterlocutor(message.roomId, message.sender.id);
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
