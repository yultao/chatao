import {
  MessageTypes,
  ProtocolLimits,
  type Envelope,
  type EventNewPayload,
  type MessageDeletedPayload,
  type MessageNewPayload,
  type PresenceChangedPayload,
  type ProtocolMessage,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import { wsOrigin } from '../config';
import { randomUuid } from '../uuid';
import { getStoredToken } from './http';

export type WsStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

export type RoomSocketHandlers = {
  onStatus?: (status: WsStatus) => void;
  onRoomJoined?: (payload: RoomJoinedPayload, envelope: ProtocolMessage) => void;
  onMessageNew?: (payload: MessageNewPayload, envelope: ProtocolMessage) => void;
  onMessageDeleted?: (payload: MessageDeletedPayload, envelope: ProtocolMessage) => void;
  onEventNew?: (payload: EventNewPayload, envelope: ProtocolMessage) => void;
  onPresenceChanged?: (payload: PresenceChangedPayload, envelope: ProtocolMessage) => void;
  onError?: (message: string, envelope?: ProtocolMessage) => void;
};

function wsUrl(token: string): string {
  return `${wsOrigin()}/ws?token=${encodeURIComponent(token)}`;
}

function makeClientEnvelope(
  type: string,
  payload: unknown,
  opts?: { roomId?: string; correlationId?: string },
): Envelope {
  const env: Envelope = {
    id: randomUuid(),
    type: type as Envelope['type'],
    timestamp: new Date().toISOString(),
    payload,
  };
  if (opts?.roomId) env.roomId = opts.roomId;
  if (opts?.correlationId) env.correlationId = opts.correlationId;
  return env;
}

/**
 * Human WebSocket session for one active room.
 * Auth via `?token=` (session token). Re-joins room on (re)connect.
 * Heartbeat + exponential backoff reconnect (Phase 6 polish).
 */
export class RoomSocket {
  private socket: WebSocket | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionallyClosed = false;
  private roomId: string | null = null;
  private handlers: RoomSocketHandlers = {};
  private status: WsStatus = 'idle';
  private reconnectAttempt = 0;
  private readonly baseReconnectMs = 1_000;
  private readonly maxReconnectMs = 30_000;

  setHandlers(handlers: RoomSocketHandlers): void {
    this.handlers = handlers;
  }

  getStatus(): WsStatus {
    return this.status;
  }

  connect(roomId: string): void {
    this.intentionallyClosed = false;
    this.roomId = roomId;
    this.reconnectAttempt = 0;
    this.open();
  }

  disconnect(): void {
    this.intentionallyClosed = true;
    this.roomId = null;
    this.clearTimers();
    if (this.socket) {
      this.socket.close(1000, 'client disconnect');
      this.socket = null;
    }
    this.setStatus('closed');
  }

  sendMessage(input: {
    text: string;
    mentions?: unknown[];
    clientMessageId?: string;
  }): void {
    if (!this.roomId || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not connected');
    }
    const payload: Record<string, unknown> = {
      roomId: this.roomId,
      text: input.text,
    };
    if (input.mentions?.length) payload.mentions = input.mentions;
    if (input.clientMessageId) payload.clientMessageId = input.clientMessageId;
    this.socket.send(
      JSON.stringify(
        makeClientEnvelope(MessageTypes.MessageSend, payload, { roomId: this.roomId }),
      ),
    );
  }

  private open(): void {
    const token = getStoredToken();
    if (!token || !this.roomId) {
      this.setStatus('error');
      this.handlers.onError?.('Missing session token or room');
      return;
    }

    this.clearTimers();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }

    this.setStatus('connecting');
    const socket = new WebSocket(wsUrl(token));
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.setStatus('open');
      this.joinRoom();
      this.startHeartbeat();
    };

    socket.onmessage = (ev) => {
      this.handleFrame(String(ev.data));
    };

    socket.onerror = () => {
      this.handlers.onError?.('WebSocket error');
    };

    socket.onclose = () => {
      this.clearHeartbeat();
      this.socket = null;
      if (this.intentionallyClosed) {
        this.setStatus('closed');
        return;
      }
      this.setStatus('closed');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.intentionallyClosed || this.reconnectTimer) return;
    const attempt = this.reconnectAttempt++;
    const delay = Math.min(this.baseReconnectMs * 2 ** attempt, this.maxReconnectMs);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private joinRoom(): void {
    if (!this.socket || !this.roomId) return;
    this.socket.send(
      JSON.stringify(
        makeClientEnvelope(
          MessageTypes.RoomJoin,
          { roomId: this.roomId, historyLimit: ProtocolLimits.defaultHistoryLimit },
          { roomId: this.roomId },
        ),
      ),
    );
  }

  private handleFrame(raw: string): void {
    let envelope: ProtocolMessage;
    try {
      envelope = JSON.parse(raw) as ProtocolMessage;
    } catch {
      this.handlers.onError?.('Invalid WebSocket frame');
      return;
    }

    switch (envelope.type) {
      case MessageTypes.RoomJoined:
        this.handlers.onRoomJoined?.(envelope.payload as RoomJoinedPayload, envelope);
        break;
      case MessageTypes.MessageNew:
        this.handlers.onMessageNew?.(envelope.payload as MessageNewPayload, envelope);
        break;
      case MessageTypes.MessageDeleted:
        this.handlers.onMessageDeleted?.(envelope.payload as MessageDeletedPayload, envelope);
        break;
      case MessageTypes.EventNew:
        this.handlers.onEventNew?.(envelope.payload as EventNewPayload, envelope);
        break;
      case MessageTypes.PresenceChanged:
        this.handlers.onPresenceChanged?.(
          envelope.payload as PresenceChangedPayload,
          envelope,
        );
        break;
      case MessageTypes.Heartbeat:
        break;
      case MessageTypes.Error: {
        const payload = envelope.payload as { message?: string; code?: string };
        this.handlers.onError?.(
          payload.message ?? payload.code ?? 'Protocol error',
          envelope,
        );
        break;
      }
      default:
        break;
    }
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(
          JSON.stringify(makeClientEnvelope(MessageTypes.Heartbeat, { seq: Date.now() })),
        );
      }
    }, ProtocolLimits.heartbeatIntervalMs);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: WsStatus): void {
    this.status = status;
    this.handlers.onStatus?.(status);
  }
}
