import {
  applyRoomSequence,
  mentionsFromMessage,
  type ActorRef,
  type MessageMention,
} from '@chatao/protocol';
import { getRoomById, membersToActors } from '../repos/rooms.js';

/**
 * Mentions for a durable send.
 *
 * Model mentions stand unless the room has a bot sequence and this sender is
 * a bot on it. Then mentions become exactly the next bot, or peer mentions
 * are cleared when the sender is the last step.
 */
export function prepareDurableMessage(opts: {
  roomId: string;
  sender: ActorRef;
  text: string;
  mentions?: readonly MessageMention[];
}): { text: string; mentions: MessageMention[] } {
  const resolved = mentionsFromMessage({
    text: opts.text,
    ...(opts.mentions ? { mentions: opts.mentions } : {}),
  });
  const room = getRoomById(opts.roomId);
  const sequence = room?.botSequence ?? [];
  const onSequence = opts.sender.kind === 'bot' && sequence.includes(opts.sender.id);
  const applied = applyRoomSequence({
    sender: opts.sender,
    sequence,
    text: opts.text,
    mentions: resolved,
    ...(onSequence ? { members: membersToActors(opts.roomId) } : {}),
  });
  return { text: applied.text, mentions: applied.mentions };
}
