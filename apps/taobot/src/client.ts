import {
  MessageTypes,
  PROTOCOL_VERSION,
  ProtocolLimits,
  enrichMentionsForSend,
  type ActorRef,
  type BotConnectedPayload,
  type BotRegisteredPayload,
  type Envelope,
  type ErrorPayload,
  type EventPublishPayload,
  type MessageNewPayload,
  type MessageSendPayload,
  type AutoActMode,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import WebSocket from 'ws';
import type { TaobotConfig } from './config.js';
import { makeEnvelope, parseEnvelope } from './envelope.js';

export type MessageHandler = (envelope: Envelope, payload: MessageNewPayload) => void | Promise<void>;

export interface TaobotClientEvents {
  connected: (info: BotConnectedPayload) => void;
  registered: (info: BotRegisteredPayload) => void;
  roomJoined: (info: RoomJoinedPayload) => void;
  messageNew: MessageHandler;
  error: (payload: ErrorPayload, envelope: Envelope) => void;
  disconnected: (code: number, reason: string) => void;
  log: (line: string) => void;
}

/**
 * Thin Protocol v1 WebSocket host for bots.
 *
 * Lifecycle: connect → bot.connect → bot.register → discover durable memberships →
 * room.join(s) → heartbeat loop.
 * On disconnect: exponential backoff reconnect, resumeSessionId when known,
 * then re-bot.register and re-room.join for every tracked room (soft reconnect).
 * CHATAO_ROOM_ID is optional; invited memberships are fetched from GET /api/bots/me/rooms.
 */
export class TaobotClient {
  readonly config: TaobotConfig;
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
  /** Rooms we intend to stay joined to (re-joined after reconnect). */
  private readonly desiredRooms = new Set<string>();
  /** Local room roster for send-side mentions[] enrich (from room.joined). */
  private readonly roomMembers = new Map<string, ActorRef[]>();
  private serverRole = '';
  private serverDuty = '';
  private serverAutoAct: AutoActMode = 'mention';
  private registeredResolvers: Array<(info: BotRegisteredPayload) => void> = [];
  private readonly handlers: {
    [K in keyof TaobotClientEvents]?: Array<TaobotClientEvents[K]>;
  } = {};
  private connectWaiters: Array<{
    resolve: (info: BotConnectedPayload) => void;
    reject: (err: Error) => void;
  }> = [];
  private roomJoinWaiters = new Map<
    string,
    Array<{ resolve: (info: RoomJoinedPayload) => void; reject: (err: Error) => void }>
  >();

  constructor(config: TaobotConfig) {
    this.config = config;
    this.displayName = config.botName;
    for (const roomId of config.roomIds) {
      this.desiredRooms.add(roomId);
    }
  }

  on<K extends keyof TaobotClientEvents>(event: K, handler: TaobotClientEvents[K]): this {
    const bucket = this.handlers[event] as TaobotClientEvents[K][] | undefined;
    if (bucket) {
      bucket.push(handler);
    } else {
      (this.handlers as Record<string, unknown[]>)[event] = [handler];
    }
    return this;
  }

  private emit<K extends keyof TaobotClientEvents>(
    event: K,
    ...args: Parameters<TaobotClientEvents[K]>
  ): void {
    const list = this.handlers[event] as TaobotClientEvents[K][] | undefined;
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

  /** Standing duty from the server bots row. */
  getDuty(): string {
    return this.serverDuty;
  }

  /** Reply policy from the server bots row. */
  getAutoAct(): AutoActMode {
    return this.serverAutoAct;
  }

  private applyOwnProfile(actor: ActorRef | undefined): void {
    if (!actor) return;
    if (this.botId && actor.id !== this.botId) return;
    if (actor.displayName) this.displayName = actor.displayName;
    if (actor.role !== undefined) this.serverRole = actor.role;
    if (actor.description !== undefined) this.serverDuty = actor.description;
    if (actor.autoAct === 'always' || actor.autoAct === 'mention') {
      this.serverAutoAct = actor.autoAct;
    }
  }

  private waitForRegistered(): Promise<BotRegisteredPayload> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timeout waiting for bot.registered'));
      }, ProtocolLimits.sendAckTimeoutMs);
      this.registeredResolvers.push((info) => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }

  /** Rooms currently tracked for join / soft-reconnect re-join. */
  getDesiredRooms(): string[] {
    return [...this.desiredRooms];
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
        this.socket.close(1000, 'taobot stop');
      } catch {
        // ignore
      }
      this.socket = null;
    }
  }

  /** Wait until bot.connected + membership/room.join bootstrap (or reject on error / timeout). */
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

  /** Track a room and send room.join if currently connected. */
  async joinRoom(roomId: string, historyLimit = ProtocolLimits.defaultHistoryLimit): Promise<RoomJoinedPayload> {
    this.desiredRooms.add(roomId);
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.botId) {
      // Will join after connect/reconnect.
      return { roomId, members: [], history: [] };
    }
    return this.sendRoomJoin(roomId, historyLimit);
  }

  sendMessage(input: MessageSendPayload & { correlationId?: string }): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected');
    }
    // Populate structured mentions[] before send (wake does not roster-guess).
    const mentions = enrichMentionsForSend({
      text: input.text,
      mentions: input.mentions,
      members: this.roomMembers.get(input.roomId),
    });
    const payload: MessageSendPayload = {
      roomId: input.roomId,
      text: input.text,
      ...(mentions.length ? { mentions } : {}),
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
      ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
    };
    this.send(
      makeEnvelope(MessageTypes.MessageSend, payload, {
        roomId: input.roomId,
        ...(input.correlationId ? { correlationId: input.correlationId } : {}),
        ...(this.botId ? { senderId: this.botId } : {}),
      }),
    );
  }

  /**
   * Publish a Runtime Event (`event.publish`).
   * These fan out as `event.new` and MUST NOT be written into Room Message history.
   */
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
          `bot.registered name=${payload.bot?.displayName ?? '?'} id=${payload.bot?.id} role=${this.serverRole} dutyChars=${this.serverDuty.length}`,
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
        if (payload.members?.length) {
          this.roomMembers.set(payload.roomId, [...payload.members]);
          const self = payload.members.find((member) => member.id === this.botId);
          if (self) this.applyOwnProfile(self);
        }
        this.log(
          `room.joined roomId=${payload.roomId} members=${payload.members?.length ?? 0} history=${payload.history?.length ?? 0}`,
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
        const list = this.handlers.messageNew;
        if (list) {
          for (const handler of list) {
            await handler(envelope, payload);
          }
        }
        return;
      }

      case MessageTypes.Heartbeat:
        // Server echo of our heartbeat (or server probe) — no-op.
        return;

      case MessageTypes.Error: {
        const payload = envelope.payload as ErrorPayload;
        this.log(`error code=${payload.code} message=${payload.message}`);
        this.emit('error', payload, envelope);
        if (!this.botId && this.connectWaiters.length) {
          const err = new Error(`bot.connect failed: ${payload.code} ${payload.message}`);
          for (const w of this.connectWaiters.splice(0)) w.reject(err);
        }
        return;
      }

      case MessageTypes.PresenceChanged: {
        const actor = (envelope.payload as { actor?: ActorRef } | undefined)?.actor;
        if (actor && this.botId && actor.id === this.botId) this.applyOwnProfile(actor);
        return;
      }

      case MessageTypes.EventNew:
      case MessageTypes.RoomLeft:
        // Acknowledge silently for Phase 2.
        return;

      default:
        this.log(`Unhandled type=${envelope.type}`);
    }
  }

  private async postConnectBootstrap(): Promise<void> {
    // Name and runtime only. Role, duty, capabilities, and reply policy stay
    // on the server row and come back on bot.registered.
    const registered = this.waitForRegistered();
    this.send(
      makeEnvelope(MessageTypes.BotRegister, {
        name: this.config.botName,
        runtime: this.config.runtime,
      }),
    );
    await registered;

    await this.refreshMembershipRooms();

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

  /** Fetch durable memberships (invite/join) and add them to desiredRooms. */
  private async refreshMembershipRooms(): Promise<void> {
    try {
      const res = await fetch(`${this.config.httpUrl}/api/bots/me/rooms`, {
        headers: { authorization: `Bearer ${this.config.botToken}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        rooms?: Array<{ id: string; name?: string }>;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(`${res.status} ${json.error ?? ''} ${json.message ?? res.statusText}`);
      }
      for (const room of json.rooms ?? []) {
        if (room.id) this.desiredRooms.add(room.id);
      }
      this.log(
        `memberships discovered=${json.rooms?.length ?? 0} desiredRooms=${[...this.desiredRooms].join(',') || '(none)'}`,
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
    const msg = `[taobot] ${line}`;
    console.log(msg);
    this.emit('log', msg);
  }
}
