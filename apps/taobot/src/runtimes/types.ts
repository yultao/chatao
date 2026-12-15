import type {
  Envelope,
  MessageMention,
  MessageNewPayload,
  RoomMessage,
  RuntimeEventKind,
} from '@chatao/protocol';
import type { BotSessionRecord, BotSessionPatch } from '../sessions.js';

/** Opaque context passed into a runtime when a bot auto-acts on a mention. */
export interface RuntimeContext {
  botId: string;
  botName: string;
  /** Standing duty from the server bots row. Empty when unset. */
  duty?: string;
  message: RoomMessage;
  envelope: Envelope;
  payload: MessageNewPayload;
  correlationId: string;
  /** Loaded BotSession for this bot+room (may be empty defaults). */
  session: BotSessionRecord;
}

export interface RuntimeEventDraft {
  kind: RuntimeEventKind;
  summary?: string;
  data?: Record<string, unknown>;
}

export interface RuntimeReply {
  text: string;
  mentions?: MessageMention[];
}

/**
 * Result of one runtime turn.
 *
 * - `reply` → durable Room Message (`message.send`) when present
 * - `events` → Runtime Event stream only (`event.publish`); never chat history
 * - `sessionPatch` → persisted onto BotSession (lastSeen / runtimeSessionId / threadId)
 */
export interface RuntimeResult {
  reply?: RuntimeReply;
  events?: RuntimeEventDraft[];
  sessionPatch?: BotSessionPatch;
}

export type RuntimeId = 'echo' | 'agentao' | 'claude-code';

/**
 * Pluggable agent runtime behind taobot.
 *
 * Implementations MUST keep Room Message history and Runtime Event stream separate:
 * thinking / tools / status go in `events`, public chat goes in `reply`.
 */
export interface RuntimeAdapter {
  readonly id: RuntimeId;
  readonly displayName: string;
  /**
   * False when credentials / CLI are missing. Host may still attach a stub
   * that documents the gap, or skip live work in smoke.
   */
  readonly available: boolean;
  /** Human-readable reason when `available` is false. */
  readonly unavailableReason?: string;
  handle(ctx: RuntimeContext): Promise<RuntimeResult>;
}

export function emptySession(botId: string, roomId: string): BotSessionRecord {
  const now = new Date().toISOString();
  return { botId, roomId, createdAt: now, updatedAt: now };
}
