import {
  MessageTypes,
  PROTOCOL_VERSION,
  ProtocolLimits,
  enrichMentionsForSend,
  type ActorRef,
  type AttachmentRef,
  type AutoActMode,
  type BotConnectedPayload,
  type BotRegisteredPayload,
  type BotRuntimeIdentity,
  type Envelope,
  type ErrorPayload,
  type EventPublishPayload,
  type MessageNewPayload,
  type MessageSendPayload,
  type PresenceChangedPayload,
  type RoomJoinedPayload,
  type RoomLeftPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import {
  buildCollaborationSystemPrompt,
  type CollaborationPromptInput,
} from './collaboration.js';
import { makeEnvelope, parseEnvelope } from './envelope.js';
import { uploadAttachmentFile } from './attachments.js';

/** `message.send` was rejected. `reply_already_sent` means stop; do not retry. */
export class MessageSendRejected extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`send_failed: ${code} ${message}`);
    this.name = 'MessageSendRejected';
    this.code = code;
  }
}

export function isReplyAlreadySent(err: unknown): boolean {
  return err instanceof MessageSendRejected && err.code === 'reply_already_sent';
}
import {
  downloadAttachment,
  httpUrlFromWsUrl,
  listBotRooms,
  uploadAttachment,
  type DownloadedAttachment,
  type UploadAttachmentInput,
} from './http.js';
import { RoomContext, type RoomParticipant } from './room-context.js';
import {
  formatRoomTranscriptForPrompt,
  type TranscriptFormatOptions,
} from './transcript.js';

export type MessageHandler = (
  envelope: Envelope,
  payload: MessageNewPayload,
) => void | Promise<void>;

export interface ChataoBotEvents {
  connected: (info: BotConnectedPayload) => void;
  registered: (info: BotRegisteredPayload) => void;
  roomJoined: (info: RoomJoinedPayload) => void;
  presenceChanged: (info: PresenceChangedPayload) => void;
  roomLeft: (info: RoomLeftPayload) => void;
  messageNew: MessageHandler;
  error: (payload: ErrorPayload, envelope: Envelope) => void;
  disconnected: (code: number, reason: string) => void;
  log: (line: string) => void;
}

export interface ChataoBotConfig {
  /** WebSocket endpoint, e.g. ws://127.0.0.1:8787/ws */
  wsUrl: string;
  /**
   * HTTP origin for membership/session APIs, e.g. http://127.0.0.1:8787.
   * Defaults to deriving from `wsUrl` (`ws://host/ws` → `http://host`).
   */
  httpUrl?: string;
  /** Bot token (`chtb_…`). */
  botToken: string;
  /**
   * Deprecated and ignored: the server database owns the bot name.
   * Kept optional so older callers still compile; never sent on register.
   */
  botName?: string;
  /**
   * Safe runtime identity announced on `bot.register` (implementation / model /
   * baseUrl / provider / params). Bot-side report only — omit secrets and local paths.
   * Role, duty, capabilities, and reply policy are read from the server row
   * after connect. They are not sent on register.
   */
  runtime?: BotRuntimeIdentity;
  /**
   * Extra rooms to join (and re-join after reconnect).
   * Durable memberships from GET /api/bots/me/rooms are also auto-joined unless
   * `autoJoinMemberships` is false. `CHATAO_ROOM_ID` maps here and is optional.
   */
  roomIds?: string[];
  /**
   * After connect/register, fetch durable memberships and `room.join` each.
   * Default true. Soft reconnect re-fetches and re-joins.
   */
  autoJoinMemberships?: boolean;
  /** Initial reconnect delay (ms); doubles up to maxReconnectDelayMs. */
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  /** Wait for message.new ACK after sendMessageAndWait. */
  sendAckTimeoutMs?: number;
  /**
   * Recent durable messages cached per room for transcript context
   * (`getRoomHistory` / `buildRoomTranscriptPrompt`). Default 50; 0 disables.
   */
  roomHistoryLimit?: number;
}

/**
 * Protocol v1 WebSocket client for third-party bots.
 *
 * Lifecycle: connect → bot.connect → bot.register → discover memberships →
 * room.join(s) → heartbeat.
 * Soft reconnect: resumeSessionId when known, then re-register and re-join.
 *
 * `message.new` is the durable ACK for `message.send`. Use `sendMessageAndWait`
 * to await that ACK (or a correlated `error`) with a timeout.
 */
export class ChataoBot {
  readonly config: Required<
    Pick<
      ChataoBotConfig,
      | 'wsUrl'
      | 'httpUrl'
      | 'botToken'
      | 'autoJoinMemberships'
      | 'reconnectDelayMs'
      | 'maxReconnectDelayMs'
      | 'sendAckTimeoutMs'
    >
  > & {
    roomIds: string[];
    runtime?: BotRuntimeIdentity;
  };

  /**
   * Local room state: rosters, reply policy, and capped transcript cache.
   * Updated from room.joined / presence.changed / message.new.
   */
  readonly roomContext: RoomContext;

  private socket: WebSocket | null = null;
  private botId: string | null = null;
  private sessionId: string | null = null;
  private displayName: string;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private stopped = false;
  private intentionalClose = false;
  /** True after membership discovery + room.join bootstrap for the current socket. */
  private bootstrapComplete = false;
  private readonly desiredRooms = new Set<string>();
  /** Server bots-row profile, filled from `bot.registered` (and later self presence). */
  private serverDuty = '';
  private serverCapabilities: string[] = [];
  private serverAutoAct: AutoActMode = 'mention';
  /** Configured model from the bots row; undefined = default. */
  private serverModel: string | undefined;
  private registeredResolvers: Array<(info: BotRegisteredPayload) => void> = [];
  private readonly handlers: {
    [K in keyof ChataoBotEvents]?: Array<ChataoBotEvents[K]>;
  } = {};
  private connectWaiters: Array<{
    resolve: (info: BotConnectedPayload) => void;
    reject: (err: Error) => void;
  }> = [];
  private roomJoinWaiters = new Map<
    string,
    Array<{ resolve: (info: RoomJoinedPayload) => void; reject: (err: Error) => void }>
  >();
  private ackWaiters = new Map<
    string,
    Array<{
      resolve: (message: RoomMessage) => void;
      reject: (err: Error) => void;
      envelopeId: string;
    }>
  >();

  constructor(config: ChataoBotConfig) {
    this.config = {
      wsUrl: config.wsUrl,
      httpUrl: config.httpUrl ?? httpUrlFromWsUrl(config.wsUrl),
      botToken: config.botToken,
      roomIds: config.roomIds ?? [],
      autoJoinMemberships: config.autoJoinMemberships !== false,
      reconnectDelayMs: config.reconnectDelayMs ?? 1_000,
      maxReconnectDelayMs: config.maxReconnectDelayMs ?? 30_000,
      sendAckTimeoutMs: config.sendAckTimeoutMs ?? ProtocolLimits.sendAckTimeoutMs,
      ...(config.runtime ? { runtime: config.runtime } : {}),
    };
    this.roomContext = new RoomContext(config.roomHistoryLimit);
    this.displayName = '';
    for (const roomId of this.config.roomIds) {
      this.desiredRooms.add(roomId);
    }
  }

  /** Rooms currently tracked for join / soft-reconnect re-join. */
  getDesiredRooms(): string[] {
    return [...this.desiredRooms];
  }

  on<K extends keyof ChataoBotEvents>(event: K, handler: ChataoBotEvents[K]): this {
    const bucket = this.handlers[event] as ChataoBotEvents[K][] | undefined;
    if (bucket) {
      bucket.push(handler);
    } else {
      (this.handlers as Record<string, unknown[]>)[event] = [handler];
    }
    return this;
  }

  private emit<K extends keyof ChataoBotEvents>(
    event: K,
    ...args: Parameters<ChataoBotEvents[K]>
  ): void {
    const list = this.handlers[event] as ChataoBotEvents[K][] | undefined;
    if (!list) return;
    for (const handler of list) {
      (handler as (...a: unknown[]) => void)(...args);
    }
  }

  getBotId(): string | null {
    return this.botId;
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  getDisplayName(): string {
    return this.displayName;
  }

  /** Standing duty (`description`) from the server bots row. */
  getDuty(): string {
    return this.serverDuty;
  }

  /** Reply policy from the server bots row. `mention` until registered. */
  getAutoAct(): AutoActMode {
    return this.serverAutoAct;
  }

  /** Configured model from the server bots row; undefined = default. */
  getServerModel(): string | undefined {
    return this.serverModel;
  }

  /** Capability tags from the server bots row. */
  getCapabilities(): string[] {
    return [...this.serverCapabilities];
  }

  private applyOwnProfile(actor: ActorRef | undefined): void {
    if (!actor) return;
    if (this.botId && actor.id !== this.botId) return;
    if (actor.displayName) this.displayName = actor.displayName;
    if (actor.description !== undefined) this.serverDuty = actor.description;
    if (actor.capabilities) this.serverCapabilities = [...actor.capabilities];
    if (actor.autoAct === 'always' || actor.autoAct === 'mention') {
      this.serverAutoAct = actor.autoAct;
    }
    // Own profile always comes from botToActor, so omission means default.
    this.serverModel = actor.model?.trim() || undefined;
  }

  private waitForRegistered(): Promise<BotRegisteredPayload> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timeout waiting for bot.registered'));
      }, this.config.sendAckTimeoutMs);
      this.registeredResolvers.push((info) => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }

  /** Snapshot of known participants for a room (local Room Context). */
  getRoomMembers(roomId: string): RoomParticipant[] {
    return this.roomContext.getMembers(roomId);
  }

  getRoomBots(roomId: string): RoomParticipant[] {
    return this.roomContext.getBots(roomId);
  }

  /** Cached recent messages for a room, oldest to newest. */
  getRoomHistory(roomId: string, limit?: number): RoomMessage[] {
    return this.roomContext.getHistory(roomId, limit);
  }

  /**
   * Recent room transcript formatted for an LLM prompt. Pass the waking
   * message as `latestMessageId` with `excludeLatest: true` when the
   * caller presents that message separately as the trigger, so it is
   * not duplicated.
   */
  buildRoomTranscriptPrompt(
    roomId: string,
    opts?: Omit<TranscriptFormatOptions, 'selfId'>,
  ): string {
    return formatRoomTranscriptForPrompt(this.roomContext.getHistory(roomId), {
      ...(opts ?? {}),
      ...(this.botId ? { selfId: this.botId } : {}),
    });
  }

  /**
   * Collaboration system prompt for the given room (roster + default instruction).
   * AI examples should pass this (or a customized variant) into their model.
   */
  buildRoomCollaborationPrompt(
    roomId: string,
    opts?: Omit<CollaborationPromptInput, 'members' | 'rosterOptions'> & {
      includeHumans?: boolean;
      includeSelf?: boolean;
    },
  ): string {
    const excludeActorId =
      opts?.includeSelf || !this.botId ? undefined : this.botId;
    return buildCollaborationSystemPrompt({
      members: this.roomContext.getMembers(roomId),
      ...(opts?.instruction !== undefined ? { instruction: opts.instruction } : {}),
      ...(opts?.extra !== undefined ? { extra: opts.extra } : {}),
      rosterOptions: {
        includeHumans: opts?.includeHumans === true,
        ...(excludeActorId ? { excludeActorId } : {}),
      },
    });
  }

  /** Start connecting (and keep reconnecting until stop()). */
  start(): void {
    this.stopped = false;
    this.intentionalClose = false;
    this.openSocket();
  }

  /** Graceful shutdown — no reconnect. */
  stop(): void {
    this.stopped = true;
    this.intentionalClose = true;
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close(1000, 'chatao-sdk stop');
      } catch {
        // ignore
      }
      this.socket = null;
    }
  }

  waitUntilConnected(timeoutMs = 15_000): Promise<BotConnectedPayload> {
    if (this.botId && this.sessionId && this.bootstrapComplete) {
      return Promise.resolve({
        botId: this.botId,
        sessionId: this.sessionId,
        protocolVersion: PROTOCOL_VERSION,
        serverTime: new Date().toISOString(),
      });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.connectWaiters = this.connectWaiters.filter((w) => w.resolve !== resolve);
        reject(new Error('Timed out waiting for bot.connected'));
      }, timeoutMs);
      this.connectWaiters.push({
        resolve: (info) => {
          clearTimeout(timer);
          resolve(info);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  async joinRoom(
    roomId: string,
    historyLimit = ProtocolLimits.defaultHistoryLimit,
  ): Promise<RoomJoinedPayload> {
    this.desiredRooms.add(roomId);
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.botId) {
      return { roomId, members: [], history: [] };
    }
    return this.sendRoomJoin(roomId, historyLimit);
  }

  /**
   * Upload one file to a room (bot must be a member). Pass the returned
   * ref's `id` in `attachmentIds` on `sendMessage` / `sendMessageAndWait`.
   */
  uploadAttachment(roomId: string, input: UploadAttachmentInput): Promise<AttachmentRef> {
    return uploadAttachment(this.config.httpUrl, this.config.botToken, roomId, input);
  }

  /** Upload a local media file (image/video) to a room by path. */
  uploadFile(roomId: string, filePath: string): Promise<AttachmentRef> {
    return uploadAttachmentFile(
      this.config.httpUrl,
      this.config.botToken,
      roomId,
      filePath,
    );
  }

  /**
   * Download one attachment's bytes (bot must be a member of the
   * attachment's room). Accepts the id or the AttachmentRef itself.
   */
  downloadAttachment(
    attachment: string | AttachmentRef,
  ): Promise<DownloadedAttachment> {
    const id = typeof attachment === 'string' ? attachment : attachment.id;
    return downloadAttachment(this.config.httpUrl, this.config.botToken, id);
  }

  /**
   * Fire-and-forget `message.send`. Prefer `sendMessageAndWait` when you need ACK.
   */
  sendMessage(input: MessageSendPayload & { correlationId?: string }): string {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected');
    }
    const clientMessageId = input.clientMessageId ?? randomUUID();
    // Post-process model/UI text into structured mentions[] before send.
    const mentions = enrichMentionsForSend({
      text: input.text,
      mentions: input.mentions,
      members: this.roomContext.getMembers(input.roomId),
    });
    const payload: MessageSendPayload = {
      roomId: input.roomId,
      text: input.text,
      clientMessageId,
      ...(mentions.length ? { mentions } : {}),
      ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    };
    const envelope = makeEnvelope(MessageTypes.MessageSend, payload, {
      roomId: input.roomId,
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
      ...(this.botId ? { senderId: this.botId } : {}),
    });
    this.send(envelope);
    return clientMessageId;
  }

  /**
   * Send a durable message and wait for `message.new` ACK (matched by clientMessageId)
   * or a correlated protocol `error`. Retries are safe: same clientMessageId is idempotent.
   */
  sendMessageAndWait(
    input: MessageSendPayload & { correlationId?: string },
    timeoutMs = this.config.sendAckTimeoutMs,
  ): Promise<RoomMessage> {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected'));
    }
    const clientMessageId = input.clientMessageId ?? randomUUID();
    // Post-process model/UI text into structured mentions[] before send.
    const mentions = enrichMentionsForSend({
      text: input.text,
      mentions: input.mentions,
      members: this.roomContext.getMembers(input.roomId),
    });
    const payload: MessageSendPayload = {
      roomId: input.roomId,
      text: input.text,
      clientMessageId,
      ...(mentions.length ? { mentions } : {}),
      ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    };
    const envelope = makeEnvelope(MessageTypes.MessageSend, payload, {
      roomId: input.roomId,
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
      ...(this.botId ? { senderId: this.botId } : {}),
    });

    return new Promise<RoomMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.removeAckWaiter(clientMessageId, resolve);
        reject(new Error(`Timed out waiting for message.new ACK (${clientMessageId})`));
      }, timeoutMs);

      const waiter = {
        envelopeId: envelope.id,
        resolve: (message: RoomMessage) => {
          clearTimeout(timer);
          resolve(message);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      const list = this.ackWaiters.get(clientMessageId) ?? [];
      list.push(waiter);
      this.ackWaiters.set(clientMessageId, list);

      try {
        this.send(envelope);
      } catch (err) {
        this.removeAckWaiter(clientMessageId, waiter.resolve);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /**
   * Wake ack for a `message.new` this bot decided to act on.
   * `event.new` kind `wake` with `data.messageId` and this bot as actor.
   * Not a room message. Callers must not treat the fan-out as a new wake.
   */
  acknowledgeWake(roomId: string, messageId: string): void {
    this.publishEvent({
      roomId,
      kind: 'wake',
      data: { messageId },
    });
  }

  publishEvent(input: EventPublishPayload & { correlationId?: string }): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected');
    }
    const payload: EventPublishPayload = {
      roomId: input.roomId,
      kind: input.kind,
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
      ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
    };
    this.send(
      makeEnvelope(MessageTypes.EventPublish, payload, {
        roomId: input.roomId,
        ...(input.correlationId ? { correlationId: input.correlationId } : {}),
        ...(this.botId ? { senderId: this.botId } : {}),
      }),
    );
  }

  private removeAckWaiter(
    clientMessageId: string,
    resolve: (message: RoomMessage) => void,
  ): void {
    const list = this.ackWaiters.get(clientMessageId);
    if (!list) return;
    const next = list.filter((w) => w.resolve !== resolve);
    if (next.length) this.ackWaiters.set(clientMessageId, next);
    else this.ackWaiters.delete(clientMessageId);
  }

  private openSocket(): void {
    if (this.stopped) return;
    this.log(`Connecting to ${this.config.wsUrl}`);
    const ws = new WebSocket(this.config.wsUrl);
    this.socket = ws;

    ws.on('open', () => {
      this.log('WebSocket open — sending bot.connect');
      const connectPayload: {
        token: string;
        protocolVersion: typeof PROTOCOL_VERSION;
        resumeSessionId?: string;
      } = {
        token: this.config.botToken,
        protocolVersion: PROTOCOL_VERSION,
      };
      if (this.sessionId) {
        connectPayload.resumeSessionId = this.sessionId;
      }
      this.send(makeEnvelope(MessageTypes.BotConnect, connectPayload));
    });

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      const envelope = parseEnvelope(raw);
      if (!envelope) {
        this.log('Ignoring non-envelope frame');
        return;
      }
      void this.handleEnvelope(envelope);
    });

    ws.on('close', (code, reasonBuf) => {
      const reason = reasonBuf.toString('utf8') || '(no reason)';
      this.clearHeartbeat();
      this.socket = null;
      this.bootstrapComplete = false;
      this.emit('disconnected', code, reason);
      this.log(`WebSocket closed code=${code} reason=${reason}`);
      if (!this.stopped && !this.intentionalClose) {
        this.scheduleReconnect();
      }
    });

    ws.on('error', (err) => {
      this.log(`WebSocket error: ${err.message}`);
    });
  }

  private async handleEnvelope(envelope: Envelope): Promise<void> {
    switch (envelope.type) {
      case MessageTypes.BotConnected: {
        const payload = envelope.payload as BotConnectedPayload;
        this.botId = payload.botId;
        this.sessionId = payload.sessionId;
        this.bootstrapComplete = false;
        this.reconnectAttempt = 0;
        this.log(
          `bot.connected botId=${payload.botId} sessionId=${payload.sessionId} resumed=${Boolean(payload.resumed)}`,
        );
        this.emit('connected', payload);
        this.startHeartbeat();
        await this.postConnectBootstrap();
        this.bootstrapComplete = true;
        for (const w of this.connectWaiters.splice(0)) w.resolve(payload);
        return;
      }

      case MessageTypes.BotRegistered: {
        const payload = envelope.payload as BotRegisteredPayload;
        this.applyOwnProfile(payload.bot);
        this.log(
          `bot.registered name=${payload.bot?.displayName ?? '?'} id=${payload.bot?.id} dutyChars=${this.serverDuty.length} autoAct=${this.serverAutoAct}`,
        );
        const waiters = this.registeredResolvers.splice(0);
        for (const resolve of waiters) resolve(payload);
        this.emit('registered', payload);
        return;
      }

      case MessageTypes.RoomJoined: {
        const payload = envelope.payload as RoomJoinedPayload;
        // Track server-pushed joins (invite while already connected) for reconnect.
        if (payload.roomId) this.desiredRooms.add(payload.roomId);
        const self = payload.members?.find((member) => member.id === this.botId);
        if (self) this.applyOwnProfile(self);
        this.roomContext.applyRoomJoined(payload);
        this.log(
          `room.joined roomId=${payload.roomId} members=${payload.members?.length ?? 0} history=${payload.history?.length ?? 0} policy=${payload.autoActPolicy ?? 'decide'}`,
        );
        this.emit('roomJoined', payload);
        const waiters = this.roomJoinWaiters.get(payload.roomId);
        if (waiters?.length) {
          this.roomJoinWaiters.delete(payload.roomId);
          for (const w of waiters) w.resolve(payload);
        }
        return;
      }

      case MessageTypes.MessageNew: {
        const payload = envelope.payload as MessageNewPayload;
        if (payload.message?.sender) {
          this.roomContext.upsertParticipant(payload.message.roomId, payload.message.sender);
        }
        // Cache before handlers run so a woken bot's transcript includes
        // the message that woke it (and every peer message before it).
        if (payload.message) {
          this.roomContext.appendMessage(payload.message);
        }
        if (payload.roomAutoActPolicy && payload.message?.roomId) {
          this.roomContext.setRoomAutoAct(payload.message.roomId, payload.roomAutoActPolicy);
        }
        const clientMessageId = payload.message.clientMessageId;
        if (clientMessageId && this.ackWaiters.has(clientMessageId)) {
          const waiters = this.ackWaiters.get(clientMessageId) ?? [];
          this.ackWaiters.delete(clientMessageId);
          for (const w of waiters) w.resolve(payload.message);
        }
        const list = this.handlers.messageNew;
        if (list) {
          for (const handler of list) {
            await handler(envelope, payload);
          }
        }
        return;
      }

      case MessageTypes.Heartbeat:
        return;

      case MessageTypes.Error: {
        const payload = envelope.payload as ErrorPayload;
        this.log(`error code=${payload.code} message=${payload.message}`);
        this.emit('error', payload, envelope);
        if (!this.botId && this.connectWaiters.length) {
          const err = new Error(`bot.connect failed: ${payload.code} ${payload.message}`);
          for (const w of this.connectWaiters.splice(0)) w.reject(err);
        }
        if (payload.failedMessageId) {
          for (const [key, waiters] of this.ackWaiters) {
            const matched = waiters.filter((w) => w.envelopeId === payload.failedMessageId);
            if (!matched.length) continue;
            const remaining = waiters.filter((w) => w.envelopeId !== payload.failedMessageId);
            if (remaining.length) this.ackWaiters.set(key, remaining);
            else this.ackWaiters.delete(key);
            for (const w of matched) {
              w.reject(new MessageSendRejected(payload.code, payload.message));
            }
          }
        }
        return;
      }

      case MessageTypes.PresenceChanged: {
        const payload = envelope.payload as PresenceChangedPayload;
        if (payload.actor && this.botId && payload.actor.id === this.botId) {
          this.applyOwnProfile(payload.actor);
        }
        const roomId = payload.roomId ?? envelope.roomId;
        if (roomId && payload.actor) {
          if (payload.status === 'offline') {
            this.roomContext.upsertParticipant(roomId, payload.actor, 'offline');
          } else {
            this.roomContext.upsertParticipant(roomId, payload.actor, payload.status);
          }
        }
        this.emit('presenceChanged', payload);
        return;
      }

      case MessageTypes.MessageDeleted:
        // Removal notice. Not history, and not a reason to call shouldAutoAct.
        return;

      case MessageTypes.EventNew:
        // Includes wake acks. Not a room message: do not call shouldAutoAct or start a turn.
        return;

      case MessageTypes.RoomLeft: {
        const payload = envelope.payload as RoomLeftPayload;
        // Only clear local roster when *we* left; peer leaves arrive as presence.offline.
        if (envelope.senderId && this.botId && envelope.senderId === this.botId) {
          this.roomContext.clearRoom(payload.roomId);
        }
        this.emit('roomLeft', payload);
        return;
      }

      default:
        this.log(`Unhandled type=${envelope.type}`);
    }
  }

  private async postConnectBootstrap(): Promise<void> {
    const registered = this.waitForRegistered();
    this.send(
      makeEnvelope(MessageTypes.BotRegister, {
        ...(this.config.runtime ? { runtime: this.config.runtime } : {}),
      }),
    );
    await registered;

    // Database Model is the turn model when set. Report that value so
    // the detail page shows the model the next turn actually uses.
    const serverModel = this.serverModel;
    if (
      this.config.runtime &&
      serverModel &&
      this.config.runtime.model !== serverModel
    ) {
      this.config.runtime = { ...this.config.runtime, model: serverModel };
      const registeredAgain = this.waitForRegistered();
      this.send(
        makeEnvelope(MessageTypes.BotRegister, {
          runtime: this.config.runtime,
        }),
      );
      await registeredAgain;
    }

    if (this.config.autoJoinMemberships) {
      await this.refreshMembershipRooms();
    }

    // Soft reconnect + configured rooms: always re-room.join for desired rooms.
    for (const roomId of this.desiredRooms) {
      try {
        await this.sendRoomJoin(roomId);
      } catch (err) {
        this.log(
          `room.join failed for ${roomId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  /** Fetch durable memberships and add them to desiredRooms. */
  private async refreshMembershipRooms(): Promise<void> {
    try {
      const rooms = await listBotRooms(this.config.httpUrl, this.config.botToken);
      for (const room of rooms) {
        this.desiredRooms.add(room.id);
        if (room.autoActPolicy) {
          this.roomContext.setRoomAutoAct(room.id, room.autoActPolicy);
        }
      }
      this.log(
        `memberships discovered=${rooms.length} desiredRooms=${[...this.desiredRooms].join(',') || '(none)'}`,
      );
    } catch (err) {
      this.log(
        `listBotRooms failed: ${err instanceof Error ? err.message : String(err)} — joining configured rooms only`,
      );
    }
  }

  private sendRoomJoin(
    roomId: string,
    historyLimit = ProtocolLimits.defaultHistoryLimit,
  ): Promise<RoomJoinedPayload> {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected'));
        return;
      }

      const timeout = setTimeout(() => {
        const list = this.roomJoinWaiters.get(roomId);
        if (list) {
          this.roomJoinWaiters.set(
            roomId,
            list.filter((w) => w.resolve !== resolve),
          );
        }
        reject(new Error(`Timeout waiting for room.joined (${roomId})`));
      }, 10_000);

      const wrapped = {
        resolve: (info: RoomJoinedPayload) => {
          clearTimeout(timeout);
          resolve(info);
        },
        reject: (err: Error) => {
          clearTimeout(timeout);
          reject(err);
        },
      };
      const existing = this.roomJoinWaiters.get(roomId) ?? [];
      existing.push(wrapped);
      this.roomJoinWaiters.set(roomId, existing);

      this.send(
        makeEnvelope(
          MessageTypes.RoomJoin,
          { roomId, historyLimit },
          { roomId, ...(this.botId ? { senderId: this.botId } : {}) },
        ),
      );
    });
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      this.send(makeEnvelope(MessageTypes.Heartbeat, { seq: Date.now() }));
    }, ProtocolLimits.heartbeatIntervalMs);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const attempt = this.reconnectAttempt++;
    const delay = Math.min(
      this.config.reconnectDelayMs * 2 ** attempt,
      this.config.maxReconnectDelayMs,
    );
    this.log(`Reconnecting in ${delay}ms (attempt ${attempt + 1})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private send(envelope: Envelope): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not open');
    }
    this.socket.send(JSON.stringify(envelope));
  }

  private log(line: string): void {
    const msg = `[chatao-sdk] ${line}`;
    console.log(msg);
    this.emit('log', msg);
  }
}
