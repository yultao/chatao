/**
 * @chatao/sdk — Protocol v1 helpers for third-party bots.
 *
 * Implement the Protocol against a running Chatao server without changing the server.
 * See docs/sdk.md and taobots/openai-stream-bot.
 */

export {
  ChataoBot,
  MessageSendRejected,
  isReplyAlreadySent,
  type ChataoBotConfig,
  type ChataoBotEvents,
  type MessageHandler,
} from './client.js';
export {
  startBot,
  type StartBotInput,
  type RunningBot,
  type BotTurn,
  type BotReply,
  type ReplyMethod,
  type BotStart,
  type BotProgressKind,
} from './start-bot.js';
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
  wsUrlFromHttpUrl,
  getBotSession,
  upsertBotSession,
  uploadAttachment,
  downloadAttachment,
  type UploadAttachmentInput,
  type DownloadedAttachment,
  type PublicBotToken,
  type CreatedBotResponse,
  type BotSessionRecord,
  type BotRoomMembership,
} from './http.js';

export { RoomTurnQueue } from './room-queue.js';
export {
  uploadAttachmentFile,
  mediaPathLine,
  mimeTypeFor,
  type MaterializedAttachment,
  type FailedAttachment,
  type MaterializedTurnAttachments,
} from './attachments.js';
export {
  RoomContext,
  ROOM_HISTORY_LIMIT,
  mergeActorRef,
  type RoomParticipant,
} from './room-context.js';
export {
  formatRoomTranscriptForPrompt,
  type TranscriptFormatOptions,
} from './transcript.js';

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
  resolveEffectiveAutoAct,
  isContinuationAddressed,
  messageIdempotencyKey,
  mentionedBotIds,
  parseAnnotatedMentions,
  parseRosterMentions,
  mergeMentions,
  mentionsFromMessage,
  enrichMentionsForSend,
  sanitizeBotRuntimeIdentity,
  attachmentKindForMimeType,
  type AttachmentKind,
  type AttachmentRef,
  type AutoActMode,
  type AutoActContext,
  type AutoActDecision,
  type RoomAutoActPolicy,
  type ShouldAutoActInput,
  type BotRuntimeIdentity,
  type RoomMessage,
} from '@chatao/protocol';
