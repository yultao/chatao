import { mentionsFromMessage, type ActorRef, type MessageMention } from '@chatao/protocol';
import { rewriteWithFlow } from '../repos/flows.js';
import { getRoomById, membersToActors } from '../repos/rooms.js';

/**
 * Mentions for a durable send.
 *
 * The room contributes only its selected flow id. That flow's code rewrites
 * mentions, or the model's mentions stand when the room has no flow.
 * This function does not track steps or choose edges.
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
  const flowId = getRoomById(opts.roomId)?.flowId;
  if (!flowId) return { text: opts.text, mentions: resolved };
  return rewriteWithFlow(flowId, {
    sender: opts.sender,
    text: opts.text,
    mentions: resolved,
    members: membersToActors(opts.roomId),
  });
}
