import { randomUUID } from 'node:crypto';
import type { Envelope, MessageType } from '@chatao/protocol';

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
    id: opts?.id ?? randomUUID(),
    type,
    timestamp: opts?.timestamp ?? new Date().toISOString(),
    payload,
  };
  if (opts?.roomId) env.roomId = opts.roomId;
  if (opts?.senderId) env.senderId = opts.senderId;
  if (opts?.correlationId) env.correlationId = opts.correlationId;
  return env;
}

export function parseEnvelope(raw: string): Envelope | null {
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
  return parsed as Envelope;
}
