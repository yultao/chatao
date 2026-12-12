/**
 * Client mirror of server human↔bot continuity for the room header.
 * Server remains authoritative for wakes; this only drives the active-bot label.
 */
import { mentionedBotIds, type ActorRef, type RoomMessage } from '@chatao/protocol';

export type ActiveBotLabel = {
  id: string;
  displayName: string;
};

function displayNameForBot(
  botId: string,
  members: readonly ActorRef[],
  message: RoomMessage,
): string {
  const member = members.find((m) => m.id === botId && m.kind === 'bot');
  if (member?.displayName) return member.displayName;
  const mention = message.mentions?.find((m) => m.id === botId && m.kind === 'bot');
  if (mention?.displayName) return mention.displayName;
  return botId;
}

/**
 * Next active-bot label after a durable room message, for the viewing human.
 * Matches server rules: one follow-up; break if someone else speaks; bots never grant.
 */
export function nextActiveBotLabel(opts: {
  prev: ActiveBotLabel | null;
  message: RoomMessage;
  viewerId: string;
  members: readonly ActorRef[];
  /** Parent message when this message replies; used to detect reply-to-bot. */
  replyParent?: RoomMessage | null;
}): ActiveBotLabel | null {
  const { prev, message, viewerId, members, replyParent } = opts;
  const sender = message.sender;

  if (sender.kind === 'user' && sender.id === viewerId) {
    const bots = mentionedBotIds(message.mentions);
    if (bots.length >= 1) {
      const id = bots[0]!;
      return { id, displayName: displayNameForBot(id, members, message) };
    }
    if (replyParent?.sender.kind === 'bot') {
      const id = replyParent.sender.id;
      return {
        id,
        displayName:
          replyParent.sender.displayName ?? displayNameForBot(id, members, message),
      };
    }
    // Plain message consumes the one follow-up.
    return null;
  }

  // Active bot speaking keeps the label.
  if (prev && sender.kind === 'bot' && sender.id === prev.id) {
    return prev;
  }

  // Someone else spoke → clear.
  if (sender.id !== viewerId) {
    return null;
  }

  return prev;
}
