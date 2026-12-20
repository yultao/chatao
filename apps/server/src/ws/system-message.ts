import { MessageTypes, type FlowSystemMessage } from '@chatao/protocol';
import { insertMessage } from '../repos/messages.js';
import { makeEnvelope } from './envelopes.js';
import { hub } from './hub.js';
import { finalizeMessageNewPayload } from './message-new-payload.js';
import { notifyDurableMessage } from '../export/auto-export.js';

/**
 * Persist and broadcast a flow system message (Joiner bundle or
 * Decisioner branch) after the message that triggered it. Sender kind
 * is `system`, id is the system node id, display name is 'Joiner' or
 * 'Decisioner' — that stored message is also the round/branch history
 * the executor reads on later sends. It mentions the downstream node,
 * which wakes through normal mention auto-act.
 *
 * Collaboration depth is inherited from the triggering message and the
 * tracker is not advanced: a Joiner/Decisioner is deterministic
 * plumbing inside the same chain, not a new root and not a bot hop.
 */
export function publishFlowSystemMessage(opts: {
  roomId: string;
  systemMessage: FlowSystemMessage;
  correlationId: string;
  collaborationDepth: number;
}): void {
  const message = insertMessage({
    roomId: opts.roomId,
    sender: {
      id: opts.systemMessage.senderId,
      kind: 'system',
      displayName: opts.systemMessage.displayName,
    },
    text: opts.systemMessage.text,
    ...(opts.systemMessage.mentions.length
      ? { mentions: opts.systemMessage.mentions }
      : {}),
    correlationId: opts.correlationId,
  });
  const payload = finalizeMessageNewPayload(message, opts.collaborationDepth);
  hub.broadcastToRoomIncludingSender(
    opts.roomId,
    makeEnvelope(MessageTypes.MessageNew, payload, {
      roomId: opts.roomId,
      senderId: message.sender.id,
      correlationId: opts.correlationId,
    }),
  );
  notifyDurableMessage(message);
}
