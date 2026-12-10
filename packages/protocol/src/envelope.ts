import type { MessageType } from './message-types.js';

/**
 * Every WebSocket frame that carries protocol semantics MUST be an Envelope.
 *
 * - `id` — unique message id (UUID recommended). Used for idempotency and ACK/error correlation.
 * - `type` — discriminant from MessageTypes.
 * - `timestamp` — ISO-8601 UTC when the sender created the envelope.
 * - `payload` — type-specific body.
 * - `correlationId` — optional; links replies, tool events, and collaboration chains
 *   back to a root message/task. Recommended for any bot-originated work.
 * - `roomId` — optional routing hint; required on room-scoped types.
 * - `senderId` — optional; server SHOULD overwrite/validate from the authenticated session.
 */
export interface Envelope<TType extends MessageType = MessageType, TPayload = unknown> {
  id: string;
  type: TType;
  timestamp: string;
  payload: TPayload;
  correlationId?: string;
  roomId?: string;
  senderId?: string;
}

/** Protocol version string negotiated at connect time. */
export const PROTOCOL_VERSION = '1.0' as const;
export type ProtocolVersion = typeof PROTOCOL_VERSION;

/** Soft caps recommended by Protocol v1 (servers MAY enforce). */
export const ProtocolLimits = {
  /** Max bot↔bot collaboration hops under one correlationId before the chain must stop. */
  maxCollaborationChainDepth: 10,
  /** Max concurrent in-flight tasks per bot per room. */
  maxInFlightTasksPerBotPerRoom: 1,
  /** Suggested heartbeat interval (ms). */
  heartbeatIntervalMs: 25_000,
  /** Suggested connection dead after this many ms without heartbeat/pong. */
  heartbeatTimeoutMs: 60_000,
  /** Default recent history size returned on room.joined. */
  defaultHistoryLimit: 50,
  /**
   * Suggested max time for a bot runtime turn (handle → reply/events).
   * Hosts SHOULD publish `event.publish` kind `failed` and clear in-flight on timeout.
   */
  executionTimeoutMs: 60_000,
  /** Suggested client wait for message.new ACK after message.send. */
  sendAckTimeoutMs: 15_000,
} as const;
