import type { ActorRef, BotRuntimeIdentity, PresenceStatus } from './actors.js';
import type { MessageMention } from './mentions.js';
import type { ProtocolVersion } from './envelope.js';

/** Runtime event kinds — live on the Event stream, NOT durable room message history. */
export type RuntimeEventKind =
  | 'thinking'
  | 'tool_call'
  | 'tool_result'
  | 'status'
  | 'completed'
  | 'failed'
  | 'custom';

// --- Auth / connect ---------------------------------------------------------

export interface BotConnectPayload {
  token: string;
  protocolVersion?: ProtocolVersion;
  /** Optional client-declared bot id; server is authoritative after connect. */
  botId?: string;
  /** Soft reconnect: prior session id if resuming after disconnect. */
  resumeSessionId?: string;
}

export interface BotConnectedPayload {
  botId: string;
  sessionId: string;
  protocolVersion: ProtocolVersion;
  /** Server wall clock at accept (ISO-8601). */
  serverTime: string;
  resumed?: boolean;
}

export interface BotRegisterPayload {
  name: string;
  avatarUrl?: string;
  /** Short duty label announced for agent discovery. */
  role?: string;
  /** What this bot can do — important for peer discovery / LLM rosters. */
  description?: string;
  /** Free-form capability tags (e.g. "echo", "code", "claude"). */
  capabilities?: string[];
  /**
   * When this bot auto-acts on durable room messages.
   * `mention` (default) | `always`. Peers may read it from ActorRef.
   */
  autoAct?: 'mention' | 'always';
  /**
   * Safe runtime identity (implementation / model / provider / params).
   * Bot-side report only — omit secrets, API keys, and local paths.
   */
  runtime?: BotRuntimeIdentity;
}

export interface BotRegisteredPayload {
  bot: ActorRef & { kind: 'bot' };
  role?: string;
  description?: string;
  capabilities?: string[];
  /** Echo of registered `autoAct` when set. */
  autoAct?: 'mention' | 'always';
  /** Echo of registered safe runtime identity when set. */
  runtime?: BotRuntimeIdentity;
}

// --- Rooms ------------------------------------------------------------------

export interface RoomJoinPayload {
  roomId: string;
  /** Include up to N recent durable messages in room.joined. */
  historyLimit?: number;
}

export interface RoomMessage {
  id: string;
  roomId: string;
  sender: ActorRef;
  text: string;
  mentions?: MessageMention[];
  createdAt: string;
  /** Parent / reply-to durable message id, if any. */
  replyToMessageId?: string;
  correlationId?: string;
  /**
   * Echo of the client idempotency key when one was supplied on `message.send`.
   * Clients use this to correlate ACK (`message.new`) with an in-flight send.
   */
  clientMessageId?: string;
}

export interface RoomJoinedPayload {
  roomId: string;
  /**
   * Durable members. Bot entries include discovery fields from the bot profile
   * (`role`, `description`, `capabilities`, `autoAct`) when registered.
   */
  members?: ActorRef[];
  history?: RoomMessage[];
  /**
   * In-flight Runtime Events for this room (thinking / status / tools), not
   * durable chat history. Rehydrates UI chrome after room switch / re-join.
   * Cleared when the bot publishes `completed` or `failed`.
   */
  activeEvents?: EventNewPayload[];
  /**
   * Room auto-act overlay. Pass into `shouldAutoAct({ roomPolicy })`.
   * Also advertised on each `message.new` as `roomAutoActPolicy`.
   */
  autoActPolicy?: 'default' | 'bots_decide' | 'mention_only' | 'open';
  /**
   * When true (default), mention-mode bots may continue without re-@.
   * Pass into `shouldAutoAct({ autoActContinuity })`.
   */
  autoActContinuity?: boolean;
  /**
   * Joining human's current active bot in this room (one follow-up without @),
   * when continuity is in effect. Omitted when none. Bots ignore this field.
   */
  activeBot?: { id: string; displayName?: string };
}

export interface RoomLeavePayload {
  roomId: string;
  reason?: string;
}

export interface RoomLeftPayload {
  roomId: string;
  reason?: string;
}

// --- Chat messages (durable history) ----------------------------------------

export interface MessageSendPayload {
  roomId: string;
  text: string;
  mentions?: MessageMention[];
  replyToMessageId?: string;
  /**
   * Client-generated idempotency key; often the envelope `id`.
   * Server MUST dedupe retries with the same key within a room.
   */
  clientMessageId?: string;
}

export interface MessageNewPayload {
  message: RoomMessage;
  /**
   * Server-computed collaboration depth for this durable message.
   * `0` = human/root (or non-auto) message. Each subsequent bot message in the
   * same correlation chain increments by 1. Receivers pass this into
   * `shouldAutoAct({ collaborationDepth })`.
   */
  collaborationDepth?: number;
  /**
   * Addressing hints for auto-act / conversation continuity.
   * Pass into `shouldAutoAct({ autoActContext })` so a human's one follow-up
   * can proceed without a fresh @ (reply to that bot, or their active bot).
   */
  autoActContext?: {
    replyToBotId?: string;
    activeBotId?: string;
  };
  /**
   * Room auto-act overlay from the durable room record.
   * Pass as `shouldAutoAct({ roomPolicy })`.
   * `default` | `bots_decide` | `mention_only` | `open`
   */
  roomAutoActPolicy?: 'default' | 'bots_decide' | 'mention_only' | 'open';
  /**
   * Room continuity flag (default true). Pass as `shouldAutoAct({ autoActContinuity })`.
   */
  autoActContinuity?: boolean;
}

// --- Runtime events (ephemeral / session stream) ----------------------------

export interface EventPublishPayload {
  roomId: string;
  kind: RuntimeEventKind;
  /** Human-readable summary suitable for UI status, not chat history. */
  summary?: string;
  /** Opaque structured data for tools/status (size-limited by server policy). */
  data?: Record<string, unknown>;
  /** Task this event belongs to; usually matches envelope.correlationId. */
  taskId?: string;
}

export interface EventNewPayload {
  eventId: string;
  roomId: string;
  actor: ActorRef;
  kind: RuntimeEventKind;
  summary?: string;
  data?: Record<string, unknown>;
  taskId?: string;
  correlationId?: string;
  createdAt: string;
}

// --- Presence ---------------------------------------------------------------

export interface PresenceUpdatePayload {
  status: PresenceStatus;
  roomId?: string;
}

/**
 * Presence fan-out. Also the MVP vehicle for participant profile refresh:
 * after `bot.register`, the server re-broadcasts `presence.changed` to rooms
 * the bot belongs to so peers can refresh `role` / `description` / `capabilities`
 * on the local room roster (no separate `participant.updated` in v1).
 */
export interface PresenceChangedPayload {
  actor: ActorRef;
  status: PresenceStatus;
  roomId?: string;
  at: string;
}

// --- Heartbeat / errors -----------------------------------------------------

export interface HeartbeatPayload {
  /** Optional monotonic sequence for debugging. */
  seq?: number;
}

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'invalid_payload'
  | 'unsupported_protocol'
  | 'rate_limited'
  | 'idempotency_conflict'
  | 'in_flight_limit'
  | 'collaboration_chain_limit'
  | 'self_trigger_blocked'
  | 'execution_timeout'
  | 'send_failed'
  | 'internal';

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  /** Envelope id of the message that failed, if applicable. */
  failedMessageId?: string;
  details?: Record<string, unknown>;
}
