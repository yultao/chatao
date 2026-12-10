import {
  MessageTypes,
  PROTOCOL_VERSION,
  type Envelope,
  type ErrorCode,
  type ErrorPayload,
  type MessageType,
  type ProtocolMessage,
} from '@chatao/protocol';
import { newId, nowIso } from '../util/ids.js';

export function makeEnvelope<TType extends MessageType, TPayload>(
  type: TType,
  payload: TPayload,
  opts?: {
    id?: string;
    roomId?: string;
    senderId?: string;
    correlationId?: string;
    timestamp?: string;
  },
): Envelope<TType, TPayload> {
  const env: Envelope<TType, TPayload> = {
    id: opts?.id ?? newId(),
    type,
    timestamp: opts?.timestamp ?? nowIso(),
    payload,
  };
  if (opts?.roomId) env.roomId = opts.roomId;
  if (opts?.senderId) env.senderId = opts.senderId;
  if (opts?.correlationId) env.correlationId = opts.correlationId;
  return env;
}

export function errorEnvelope(
  code: ErrorCode,
  message: string,
  opts?: {
    failedMessageId?: string;
    details?: Record<string, unknown>;
    roomId?: string;
  },
): Envelope<typeof MessageTypes.Error, ErrorPayload> {
  const payload: ErrorPayload = { code, message };
  if (opts?.failedMessageId) payload.failedMessageId = opts.failedMessageId;
  if (opts?.details) payload.details = opts.details;
  return makeEnvelope(MessageTypes.Error, payload, {
    ...(opts?.roomId ? { roomId: opts.roomId } : {}),
  });
}

export function parseEnvelope(raw: string): ProtocolMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.type !== 'string') return null;
  if (typeof obj.timestamp !== 'string') return null;
  if (!('payload' in obj)) return null;
  return parsed as ProtocolMessage;
}

export { PROTOCOL_VERSION, MessageTypes };
