/**
 * @chatao/sdk — Protocol v1 helpers for third-party bots.
 *
 * Implement the Protocol against a running Chatao server without changing the server.
 * See docs/sdk.md and examples/echo-bot.
 */

export { ChataoBot, type ChataoBotConfig, type ChataoBotEvents, type MessageHandler } from './client.js';
export { makeEnvelope, parseEnvelope } from './envelope.js';
export {
  ChataoHttpError,
  registerUser,
  loginUser,
  createBot,
  createRoom,
  listBotTokens,
  createBotToken,
  revokeBotToken,
  listBotRooms,
  httpUrlFromWsUrl,
  getBotSession,
  upsertBotSession,
  type PublicBotToken,
  type CreatedBotResponse,
  type BotSessionRecord,
  type BotRoomMembership,
} from './http.js';

export {
  RoomContext,
  mergeActorRef,
  type RoomParticipant,
  type RoomAutoActSettings,
} from './room-context.js';

export {
  DEFAULT_COLLABORATION_INSTRUCTION,
  formatRoomRosterForPrompt,
  buildCollaborationSystemPrompt,
  type RosterFormatOptions,
  type CollaborationPromptInput,
} from './collaboration.js';

export {
  MessageTypes,
  PROTOCOL_VERSION,
  ProtocolLimits,
  shouldAutoAct,
  parseAutoActMode,
  parseRoomAutoActPolicy,
  resolveBotAutoActFromEnv,
  resolveEffectiveAutoAct,
  isContinuationAddressed,
  messageIdempotencyKey,
  mentionedBotIds,
  parseAnnotatedMentions,
  parseRosterMentions,
  mergeMentions,
  mentionsFromMessage,
  enrichMentionsForSend,
  stripDisallowedPeerMentions,
  sanitizeBotRuntimeIdentity,
  type MentionRosterMember,
  type AutoActMode,
  type AutoActContext,
  type RoomAutoActPolicy,
  type AutoActDecision,
  type ShouldAutoActInput,
  type BotRuntimeIdentity,
} from '@chatao/protocol';
