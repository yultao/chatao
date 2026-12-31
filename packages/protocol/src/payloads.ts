import type { ActorAutoAct, ActorRef, BotRuntimeIdentity, PresenceStatus } from './actors.js';
import type { RoomAutoActPolicy } from './routing.js';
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
  | 'custom'
  /**
   * Wake ack. A bot emits this when it decides to act on a `message.new`.
   * `data.messageId` is that message; `event.new.actor` is the bot.
   * Not chat history: do not persist it, do not call `shouldAutoAct`, do not wake a bot.
   */
  | 'wake';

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
  /**
   * Deprecated and ignored. Bot profile (name, avatar, duty,
   * capabilities, reply policy) is managed in the server database once the
   * bot exists there; register never overwrites it. Accepted only so older
   * bot processes can still connect.
   */
  name?: string;
  /** Deprecated and ignored, like `name`. */
  avatarUrl?: string;
  /**
   * Safe runtime identity (implementation / baseUrl / model / provider / params).
   * Bot-side report only — omit secrets, API keys, and local paths.
   * This is the only field register writes.
   */
  runtime?: BotRuntimeIdentity;
}

export interface BotRegisteredPayload {
  bot: ActorRef & { kind: 'bot' };
  description?: string;
  capabilities?: string[];
  /** Server reply policy (`mention` | `always`) from the bots row. */
  autoAct?: ActorAutoAct;
  /** Echo of registered safe runtime identity when set. */
  runtime?: BotRuntimeIdentity;
}

// --- Rooms ------------------------------------------------------------------

export interface RoomJoinPayload {
  roomId: string;
  /** Include up to N recent durable messages in room.joined. */
  historyLimit?: number;
}

// --- Attachments --------------------------------------------------------------

/** How a client should present an attachment: inline image, inline video, or a file chip. */
export type AttachmentKind = 'image' | 'video' | 'file';

/**
 * A file uploaded to a room and attached to a durable message.
 * Upload: `POST /api/rooms/:roomId/attachments` (raw binary body,
 * `Content-Type` = mime type, `X-Filename` = percent-encoded filename;
 * human session or bot Bearer token, room membership required).
 * Download: `GET /api/attachments/:id` (human session + room membership).
 * The ref carries metadata only; bytes never ride the WebSocket.
 */
export interface AttachmentRef {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
}

/** Presentation kind for a mime type: `image/*` → image, `video/*` → video, else file. */
export function attachmentKindForMimeType(mimeType: string): AttachmentKind {
  const mime = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return 'file';
}

export interface RoomMessage {
  id: string;
  roomId: string;
  sender: ActorRef;
  text: string;
  /** Files attached to this message. Always an array; empty when none. */
  attachments: AttachmentRef[];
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
   * Durable members. Bot entries include server profile fields
   * (`description`, `capabilities`, `autoAct`). Roster prompts show
   * other bots' name and capabilities only, not their duty.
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
   * Joining human's current active bot in this room, when continuity is in
   * effect. Omitted when none. Bots ignore this field.
   */
  activeBot?: { id: string; displayName?: string };
  /**
   * Room reply override. Pass into `shouldAutoAct({ roomPolicy })`.
   * Smart mode is `always`, `mention` (mentions), or `decide` (bots).
   * `always` forces every bot to always. `mention` forces mention-only.
   * `decide` does not override. Manual mode is a graph and is mention only.
   */
  autoActPolicy?: RoomAutoActPolicy;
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
  /**
   * Ids of attachments already uploaded to this room by the sender
   * (see AttachmentRef). The server links them to the new message;
   * each must exist, belong to this room and sender, and be unattached.
   */
  attachmentIds?: string[];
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
   * Pass into `shouldAutoAct({ autoActContext })` so a human's later messages
   * without @ still reach their active bot, until they @ someone else.
   */
  autoActContext?: {
    replyToBotId?: string;
    activeBotId?: string;
  };
  /**
   * Room reply override from the durable room record.
   * Pass as `shouldAutoAct({ roomPolicy })`.
   */
  roomAutoActPolicy?: RoomAutoActPolicy;
}

// --- Runtime events (ephemeral / session stream) ----------------------------

export interface MessageDeletedPayload {
  roomId: string;
  /** Durable message ids removed from the room, including the one that was targeted. */
  messageIds: string[];
}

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
 * the bot belongs to so peers can refresh `description` / `capabilities`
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
  | 'reply_already_sent'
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
