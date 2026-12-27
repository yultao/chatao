/**
 * @chatao/protocol — Chatao Protocol v1
 *
 * Language-agnostic wire contract. This package MUST NOT depend on
 * @chatao/server or @chatao/client. Non-TypeScript bots implement the same
 * envelope and message types (see schemas/ and docs/protocol-v1.md).
 */

export {
  PROTOCOL_VERSION,
  ProtocolLimits,
  type Envelope,
  type ProtocolVersion,
} from './envelope.js';

export {
  MessageTypes,
  ClientToServerTypes,
  ServerToClientTypes,
  type MessageType,
} from './message-types.js';

export type {
  ActorKind,
  ActorRef,
  ActorAutoAct,
  BotRuntimeIdentity,
  PresenceStatus,
  PresenceState,
} from './actors.js';

export { sanitizeBotRuntimeIdentity } from './runtime.js';

export {
  mentionedBotIds,
  parseAnnotatedMentions,
  parseRosterMentions,
  mergeMentions,
  mentionsFromMessage,
  enrichMentionsForSend,
  type MentionKind,
  type MentionRosterMember,
  type MessageMention,
} from './mentions.js';

export { attachmentKindForMimeType } from './payloads.js';
export type {
  AttachmentKind,
  AttachmentRef,
  RuntimeEventKind,
  BotConnectPayload,
  BotConnectedPayload,
  BotRegisterPayload,
  BotRegisteredPayload,
  RoomJoinPayload,
  RoomJoinedPayload,
  RoomLeavePayload,
  RoomLeftPayload,
  RoomMessage,
  MessageSendPayload,
  MessageNewPayload,
  MessageDeletedPayload,
  EventPublishPayload,
  EventNewPayload,
  PresenceUpdatePayload,
  PresenceChangedPayload,
  HeartbeatPayload,
  ErrorCode,
  ErrorPayload,
} from './payloads.js';

export type {
  ProtocolMessage,
  BotConnectMessage,
  BotConnectedMessage,
  BotRegisterMessage,
  BotRegisteredMessage,
  RoomJoinMessage,
  RoomJoinedMessage,
  RoomLeaveMessage,
  RoomLeftMessage,
  MessageSendMessage,
  MessageNewMessage,
  MessageDeletedMessage,
  EventPublishMessage,
  EventNewMessage,
  PresenceUpdateMessage,
  PresenceChangedMessage,
  HeartbeatMessage,
  ErrorMessage,
} from './messages.js';

export {
  exportSlug,
  renderTimelineExportMarkdown,
  type TimelineExportEdge,
  type TimelineExportInput,
} from './timeline-export.js';

export {
  shouldAutoAct,
  parseAutoActMode,
  parseRoomAutoActPolicy,
  roomAutoActPolicyForFlow,
  resolveEffectiveAutoAct,
  isContinuationAddressed,
  mentionsSomeoneElse,
  messageIdempotencyKey,
  nextCollaborationDepth,
  collaborationDepthAllowsAutoAct,
  type ShouldAutoActInput,
  type AutoActDecision,
  type AutoActMode,
  type AutoActContext,
  type RoomAutoActPolicy,
} from './routing.js';

export {
  applyGraphFlow,
  evaluateDecisionExpression,
  parseDecisionExpression,
  parseRouteLabel,
  emptyFlowGraph,
  parseStoredFlowGraph,
  validateFlowGraph,
  CHAIN_FLOW_GRAPH,
  CHAIN_FLOW_ID,
  COLLECT_FLOW_GRAPH,
  COLLECT_FLOW_ID,
  CHECK_DECISION_NODE_ID,
  COLLECT_JOIN_NODE_ID,
  CHECK_FLOW_GRAPH,
  CHECK_FLOW_ID,
  HUMAN_NODE_ID,
  type ApplyFlowInput,
  type ApplyFlowResult,
  type FlowEdge,
  type FlowGraph,
  type FlowGraphValidation,
  type DecisionEvaluation,
  type DecisionExpression,
  type FlowDecisionRule,
  type FlowMember,
  type FlowNode,
  type FlowSystemMessage,
  type FlowTranscriptMessage,
} from './flow.js';
