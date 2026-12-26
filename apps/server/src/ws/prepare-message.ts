import {
  mentionsFromMessage,
  mergeMentions,
  parseRosterMentions,
  type ActorRef,
  type FlowSystemMessage,
  type MessageMention,
} from '@chatao/protocol';
import { listRoomMessages } from '../repos/messages.js';
import { rewriteWithFlow } from '../repos/flows.js';
import { getRoomById, membersToActors } from '../repos/rooms.js';

/**
 * A bot never wakes itself. Quoting a message that @-mentioned the quoter
 * copies the annotated token into the new text; without this filter the
 * copy would re-wake the sender. The token stays in the display text —
 * only the wake list drops it.
 */
function dropSelfMention(
  sender: ActorRef,
  mentions: MessageMention[],
): MessageMention[] {
  if (sender.kind !== 'bot') return mentions;
  return mentions.filter((m) => !(m.kind === 'bot' && m.id === sender.id));
}

/**
 * Mentions for a durable send.
 *
 * The room contributes only its selected flow id. That flow's graph rewrites
 * mentions, or the model's mentions stand when the room has no flow.
 * This function does not track steps or choose edges.
 */
export function prepareDurableMessage(opts: {
  roomId: string;
  sender: ActorRef;
  text: string;
  mentions?: readonly MessageMention[];
}): {
  text: string;
  mentions: MessageMention[];
  /** Joiner/Decisioner system message to persist + broadcast after this message, if any. */
  systemMessage?: FlowSystemMessage;
} {
  const explicit = mentionsFromMessage({
    text: opts.text,
    ...(opts.mentions ? { mentions: opts.mentions } : {}),
  });
  const flowId = getRoomById(opts.roomId)?.flowId;
  // Bare @Name is not a peer wake. A human @ still names a member of this
  // room, so resolve it here before the flow (if any) rewrites mentions.
  const members =
    opts.sender.kind === 'user' || flowId ? membersToActors(opts.roomId) : undefined;
  const resolved =
    opts.sender.kind === 'user'
      ? mergeMentions(explicit, parseRosterMentions(opts.text, members))
      : explicit;
  if (!flowId) return { text: opts.text, mentions: dropSelfMention(opts.sender, resolved) };
  const priorMessages = listRoomMessages(opts.roomId, 200).map((message) => ({
    sender: { id: message.sender.id, kind: message.sender.kind },
    text: message.text,
    ...(message.mentions ? { mentions: message.mentions } : {}),
  }));
  const rewritten = rewriteWithFlow(flowId, {
    sender: opts.sender,
    text: opts.text,
    mentions: resolved,
    ...(members ? { members } : {}),
    priorMessages,
  });
  return {
    text: rewritten.text,
    mentions: dropSelfMention(opts.sender, rewritten.mentions),
    ...(rewritten.systemMessage
      ? { systemMessage: rewritten.systemMessage }
      : {}),
  };
}
