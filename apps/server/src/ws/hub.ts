import type { ActorRef, EventNewPayload, ProtocolMessage, RuntimeEventKind } from '@chatao/protocol';
import { ProtocolLimits } from '@chatao/protocol';
import type { WebSocket } from 'ws';
import { newId, nowIso } from '../util/ids.js';
import { errorEnvelope, makeEnvelope, MessageTypes } from './envelopes.js';

const ACTIVE_RUNTIME_KINDS = new Set<RuntimeEventKind>([
  'thinking',
  'tool_call',
  'tool_result',
  'status',
  'custom',
]);

export type ConnectionKind = 'user' | 'bot';

export interface ConnectionState {
  id: string;
  socket: WebSocket;
  kind: ConnectionKind;
  actor: ActorRef;
  /** Bot session id after bot.connected; undefined for users. */
  sessionId?: string;
  /** Rooms this socket has room.join'd (soft reconnect requires re-join). */
  rooms: Set<string>;
  /** Last frame activity for heartbeat timeout. */
  lastSeenAt: number;
  /** In-flight task tracking: roomId → correlation/task ids (bots only). */
  inFlightByRoom: Map<string, string>;
}

/**
 * In-memory WS hub.
 *
 * Soft reconnect policy (Phase 1): membership is socket-local. After reconnect,
 * clients/bots must re-send `room.join`. Durable DB membership is separate and
 * may already exist from a prior join.
 */
class Hub {
  private readonly byId = new Map<string, ConnectionState>();
  private readonly roomSubs = new Map<string, Set<string>>();
  /**
   * Latest in-flight Runtime Event per room (actorId → event).
   * One temporary card per bot. Ephemeral — not durable history.
   */
  private readonly activeEventsByRoom = new Map<string, Map<string, EventNewPayload>>();
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;

  attach(socket: WebSocket, kind: ConnectionKind, actor: ActorRef, sessionId?: string): ConnectionState {
    const state: ConnectionState = {
      id: newId('conn'),
      socket,
      kind,
      actor,
      rooms: new Set(),
      lastSeenAt: Date.now(),
      inFlightByRoom: new Map(),
    };
    if (sessionId) state.sessionId = sessionId;
    this.byId.set(state.id, state);

    socket.on('close', () => this.detach(state.id));
    socket.on('error', () => this.detach(state.id));

    return state;
  }

  detach(connectionId: string, opts?: { announceOffline?: boolean }): void {
    const state = this.byId.get(connectionId);
    if (!state) return;
    const announce = opts?.announceOffline !== false;
    const rooms = [...state.rooms];
    for (const roomId of rooms) {
      if (announce) {
        this.broadcastPresence(roomId, state.actor, 'offline');
      }
      this.unsubscribe(connectionId, roomId);
    }
    this.byId.delete(connectionId);
  }

  get(connectionId: string): ConnectionState | undefined {
    return this.byId.get(connectionId);
  }

  /** Live sockets for an actor (a bot may have one connection; humans one). */
  connectionsForActor(actorId: string): ConnectionState[] {
    const out: ConnectionState[] = [];
    for (const state of this.byId.values()) {
      if (state.actor.id !== actorId) continue;
      if (state.socket.readyState !== state.socket.OPEN) continue;
      out.push(state);
    }
    return out;
  }

  touch(connectionId: string): void {
    const state = this.byId.get(connectionId);
    if (state) state.lastSeenAt = Date.now();
  }

  subscribe(connectionId: string, roomId: string): void {
    const state = this.byId.get(connectionId);
    if (!state) return;
    state.rooms.add(roomId);
    let set = this.roomSubs.get(roomId);
    if (!set) {
      set = new Set();
      this.roomSubs.set(roomId, set);
    }
    set.add(connectionId);
  }

  unsubscribe(connectionId: string, roomId: string): void {
    const state = this.byId.get(connectionId);
    state?.rooms.delete(roomId);
    const set = this.roomSubs.get(roomId);
    if (!set) return;
    set.delete(connectionId);
    if (set.size === 0) this.roomSubs.delete(roomId);
  }

  /** Drop all live subscriptions for a room (after durable room delete). */
  clearRoom(roomId: string): void {
    const set = this.roomSubs.get(roomId);
    if (!set) return;
    for (const connectionId of [...set]) {
      this.unsubscribe(connectionId, roomId);
    }
    this.activeEventsByRoom.delete(roomId);
  }

  /** Upsert an active (non-terminal) Runtime Event for room rejoin chrome. */
  upsertActiveEvent(event: EventNewPayload): void {
    if (!ACTIVE_RUNTIME_KINDS.has(event.kind)) return;
    let byKey = this.activeEventsByRoom.get(event.roomId);
    if (!byKey) {
      byKey = new Map();
      this.activeEventsByRoom.set(event.roomId, byKey);
    }
    byKey.set(event.actor.id, event);
  }

  /** Clear in-flight chrome for one actor (reply posted, completed, or failed). */
  clearActiveEventsForActor(roomId: string, actorId: string): void {
    const byKey = this.activeEventsByRoom.get(roomId);
    if (!byKey) return;
    byKey.delete(actorId);
    if (byKey.size === 0) this.activeEventsByRoom.delete(roomId);
  }

  /** Snapshot of in-flight Runtime Events for `room.joined` rehydrate. */
  listActiveEvents(roomId: string): EventNewPayload[] {
    const byKey = this.activeEventsByRoom.get(roomId);
    if (!byKey) return [];
    return [...byKey.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Close sockets for an actor (e.g. after bot delete). */
  disconnectActor(actorId: string, reason = 'actor_deleted'): void {
    for (const state of [...this.byId.values()]) {
      if (state.actor.id !== actorId) continue;
      try {
        state.socket.close(4001, reason);
      } catch {
        // ignore
      }
      this.detach(state.id);
    }
  }

  send(connectionId: string, message: ProtocolMessage): void {
    const state = this.byId.get(connectionId);
    if (!state || state.socket.readyState !== state.socket.OPEN) return;
    state.socket.send(JSON.stringify(message));
  }

  sendError(
    connectionId: string,
    code: Parameters<typeof errorEnvelope>[0],
    message: string,
    opts?: { failedMessageId?: string; details?: Record<string, unknown>; roomId?: string },
  ): void {
    this.send(connectionId, errorEnvelope(code, message, opts));
  }

  /**
   * Fan-out to all sockets currently subscribed via room.join.
   * MVP: all room subscribers receive message.new and event.new.
   */
  broadcastToRoom(roomId: string, message: ProtocolMessage, exceptConnectionId?: string): void {
    const set = this.roomSubs.get(roomId);
    if (!set) return;
    const raw = JSON.stringify(message);
    for (const connectionId of set) {
      if (exceptConnectionId && connectionId === exceptConnectionId) continue;
      const state = this.byId.get(connectionId);
      if (!state || state.socket.readyState !== state.socket.OPEN) continue;
      state.socket.send(raw);
    }
  }

  /** Include sender — everyone in the room who opted in via room.join. */
  broadcastToRoomIncludingSender(roomId: string, message: ProtocolMessage): void {
    this.broadcastToRoom(roomId, message);
  }

  setInFlight(connectionId: string, roomId: string, taskId: string): boolean {
    const state = this.byId.get(connectionId);
    if (!state) return false;
    if (state.inFlightByRoom.has(roomId)) return false;
    state.inFlightByRoom.set(roomId, taskId);
    return true;
  }

  clearInFlight(connectionId: string, roomId: string): void {
    this.byId.get(connectionId)?.inFlightByRoom.delete(roomId);
  }

  hasInFlight(connectionId: string, roomId: string): boolean {
    return this.byId.get(connectionId)?.inFlightByRoom.has(roomId) ?? false;
  }

  /** True when any bot has an in-flight task in this room (auto-export quiescence). */
  hasInFlightInRoom(roomId: string): boolean {
    for (const state of this.byId.values()) {
      if (state.kind === 'bot' && state.inFlightByRoom.has(roomId)) return true;
    }
    return false;
  }

  startHeartbeatWatch(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const state of this.byId.values()) {
        if (now - state.lastSeenAt > ProtocolLimits.heartbeatTimeoutMs) {
          try {
            state.socket.close(4000, 'heartbeat_timeout');
          } catch {
            // ignore
          }
          // detach announces presence offline for subscribed rooms.
          this.detach(state.id);
        }
      }
    }, Math.min(ProtocolLimits.heartbeatIntervalMs, 15_000));
    this.heartbeatTimer.unref?.();
  }

  stopHeartbeatWatch(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  /** Presence fan-out helper. */
  broadcastPresence(roomId: string, actor: ActorRef, status: 'online' | 'offline' | 'away'): void {
    this.broadcastToRoom(
      roomId,
      makeEnvelope(MessageTypes.PresenceChanged, {
        actor,
        status,
        roomId,
        at: nowIso(),
      }, { roomId, senderId: actor.id }),
    );
  }

  /**
   * Actors with a live room.join subscription (deduped by actor id).
   * This is the source of truth for "online" — durable membership alone is not.
   */
  /** True when the actor has any live socket (bot process running). */
  isActorOnline(actorId: string): boolean {
    for (const state of this.byId.values()) {
      if (state.actor.id === actorId && state.socket.readyState === state.socket.OPEN) {
        return true;
      }
    }
    return false;
  }

  listOnlineActors(roomId: string): ActorRef[] {
    const set = this.roomSubs.get(roomId);
    if (!set) return [];
    const byActor = new Map<string, ActorRef>();
    for (const connectionId of set) {
      const state = this.byId.get(connectionId);
      if (!state || state.socket.readyState !== state.socket.OPEN) continue;
      byActor.set(state.actor.id, state.actor);
    }
    return [...byActor.values()];
  }

  /**
   * Snapshot current online presence to one connection (late join / reconnect).
   * Peers already in the room keep their prior state; only the joiner needs this.
   */
  syncPresence(connectionId: string, roomId: string): void {
    const status = 'online' as const;
    for (const actor of this.listOnlineActors(roomId)) {
      this.send(
        connectionId,
        makeEnvelope(
          MessageTypes.PresenceChanged,
          {
            actor,
            status,
            roomId,
            at: nowIso(),
          },
          { roomId, senderId: actor.id },
        ),
      );
    }
  }
}

export const hub = new Hub();
