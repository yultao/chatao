import type { Envelope } from './envelope.js';
import { MessageTypes } from './message-types.js';
import type {
  BotConnectPayload,
  BotConnectedPayload,
  BotRegisterPayload,
  BotRegisteredPayload,
  ErrorPayload,
  EventNewPayload,
  EventPublishPayload,
  HeartbeatPayload,
  MessageDeletedPayload,
  MessageNewPayload,
  MessageSendPayload,
  PresenceChangedPayload,
  PresenceUpdatePayload,
  RoomJoinPayload,
  RoomJoinedPayload,
  RoomLeavePayload,
  RoomLeftPayload,
} from './payloads.js';

export type BotConnectMessage = Envelope<typeof MessageTypes.BotConnect, BotConnectPayload>;
export type BotConnectedMessage = Envelope<typeof MessageTypes.BotConnected, BotConnectedPayload>;
export type BotRegisterMessage = Envelope<typeof MessageTypes.BotRegister, BotRegisterPayload>;
export type BotRegisteredMessage = Envelope<typeof MessageTypes.BotRegistered, BotRegisteredPayload>;
export type RoomJoinMessage = Envelope<typeof MessageTypes.RoomJoin, RoomJoinPayload>;
export type RoomJoinedMessage = Envelope<typeof MessageTypes.RoomJoined, RoomJoinedPayload>;
export type RoomLeaveMessage = Envelope<typeof MessageTypes.RoomLeave, RoomLeavePayload>;
export type RoomLeftMessage = Envelope<typeof MessageTypes.RoomLeft, RoomLeftPayload>;
export type MessageSendMessage = Envelope<typeof MessageTypes.MessageSend, MessageSendPayload>;
export type MessageNewMessage = Envelope<typeof MessageTypes.MessageNew, MessageNewPayload>;
export type MessageDeletedMessage = Envelope<
  typeof MessageTypes.MessageDeleted,
  MessageDeletedPayload
>;
export type EventPublishMessage = Envelope<typeof MessageTypes.EventPublish, EventPublishPayload>;
export type EventNewMessage = Envelope<typeof MessageTypes.EventNew, EventNewPayload>;
export type PresenceUpdateMessage = Envelope<
  typeof MessageTypes.PresenceUpdate,
  PresenceUpdatePayload
>;
export type PresenceChangedMessage = Envelope<
  typeof MessageTypes.PresenceChanged,
  PresenceChangedPayload
>;
export type HeartbeatMessage = Envelope<typeof MessageTypes.Heartbeat, HeartbeatPayload>;
export type ErrorMessage = Envelope<typeof MessageTypes.Error, ErrorPayload>;

export type ProtocolMessage =
  | BotConnectMessage
  | BotConnectedMessage
  | BotRegisterMessage
  | BotRegisteredMessage
  | RoomJoinMessage
  | RoomJoinedMessage
  | RoomLeaveMessage
  | RoomLeftMessage
  | MessageSendMessage
  | MessageNewMessage
  | MessageDeletedMessage
  | EventPublishMessage
  | EventNewMessage
  | PresenceUpdateMessage
  | PresenceChangedMessage
  | HeartbeatMessage
  | ErrorMessage;
