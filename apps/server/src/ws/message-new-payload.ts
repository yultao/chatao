/**
 * Build the full `message.new` payload: collaboration depth + unified auto-act
 * context from the durable room + continuity store.
 */
import type { MessageNewPayload, RoomMessage } from '@chatao/protocol';
import { getRoomById } from '../repos/rooms.js';
import {
  buildAutoActContextForMessage,
  updateActiveInterlocutorAfterMessage,
} from './auto-act-context.js';

export function finalizeMessageNewPayload(
  message: RoomMessage,
  collaborationDepth: number,
): MessageNewPayload {
  const autoActContext = buildAutoActContextForMessage(message);
  updateActiveInterlocutorAfterMessage(message);

  const room = getRoomById(message.roomId);
  const payload: MessageNewPayload = {
    message,
    collaborationDepth,
  };
  if (Object.keys(autoActContext).length) {
    payload.autoActContext = autoActContext;
  }
  if (room) {
    payload.roomAutoActPolicy = room.autoActPolicy;
    payload.autoActContinuity = room.autoActContinuity;
  }
  return payload;
}
