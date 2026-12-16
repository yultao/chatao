/**
 * Canonical wire message type strings for Chatao Protocol v1.
 * Values are stable; do not rename without a protocol version bump.
 */
export const MessageTypes = {
  /** Bot → Server: authenticate a WebSocket connection with a bot token. */
  BotConnect: 'bot.connect',
  /** Server → Bot: connection accepted; includes session metadata. */
  BotConnected: 'bot.connected',

  /** Bot → Server: announce name, avatar, and runtime. Profile fields stay on the server. */
  BotRegister: 'bot.register',
  /** Server → Bot: registration acknowledged with canonical bot identity. */
  BotRegistered: 'bot.registered',

  /** Client|Bot → Server: join a room (subscribe + optional history bootstrap). */
  RoomJoin: 'room.join',
  /** Server → Client|Bot: join confirmed; may include recent history snapshot. */
  RoomJoined: 'room.joined',
  /** Client|Bot → Server: leave a room. */
  RoomLeave: 'room.leave',
  /** Server → Client|Bot: leave confirmed or forced leave. */
  RoomLeft: 'room.left',

  /** Client|Bot → Server: publish a chat message into a room. */
  MessageSend: 'message.send',
  /** Server → Room subscribers: a chat message was accepted and is durable history. */
  MessageNew: 'message.new',
  /**
   * Server → Room subscribers: durable messages were removed.
   * Not a room message and not history. Must not call shouldAutoAct or wake a bot.
   */
  MessageDeleted: 'message.deleted',

  /** Bot → Server (or Server → subscribers): publish a runtime event (not chat history). */
  EventPublish: 'event.publish',
  /** Server → interested subscribers: fan-out of a runtime event. */
  EventNew: 'event.new',

  /** Any → Server / Server → Any: presence update (online|offline|away). */
  PresenceUpdate: 'presence.update',
  /** Server → Room: presence of a member changed. */
  PresenceChanged: 'presence.changed',

  /** Either direction: keepalive / liveness probe. */
  Heartbeat: 'heartbeat',
  /** Server → Any: protocol or application error for a prior message. */
  Error: 'error',
} as const;

export type MessageType = (typeof MessageTypes)[keyof typeof MessageTypes];

/** Message types that originate from a bot (or client acting as sender) toward the server. */
export const ClientToServerTypes = [
  MessageTypes.BotConnect,
  MessageTypes.BotRegister,
  MessageTypes.RoomJoin,
  MessageTypes.RoomLeave,
  MessageTypes.MessageSend,
  MessageTypes.EventPublish,
  MessageTypes.PresenceUpdate,
  MessageTypes.Heartbeat,
] as const;

/** Message types that originate from the server toward clients/bots. */
export const ServerToClientTypes = [
  MessageTypes.BotConnected,
  MessageTypes.BotRegistered,
  MessageTypes.RoomJoined,
  MessageTypes.RoomLeft,
  MessageTypes.MessageNew,
  MessageTypes.MessageDeleted,
  MessageTypes.EventNew,
  MessageTypes.PresenceChanged,
  MessageTypes.Heartbeat,
  MessageTypes.Error,
] as const;
