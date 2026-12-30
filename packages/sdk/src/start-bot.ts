/**
 * Author-facing bot start. Routing, wake ack, queueing, and send stay here.
 * The bot-named file owns the model call and returns the public reply.
 */
import {
  shouldAutoAct,
  type AttachmentRef,
  type BotRuntimeIdentity,
  type MessageNewPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { ChataoBot, isReplyAlreadySent } from './client.js';
import {
  wsUrlFromHttpUrl,
  type DownloadedAttachment,
  type UploadAttachmentInput,
} from './http.js';
import { RoomTurnQueue } from './room-queue.js';
import {
  attachReplyMedia,
  attachmentPromptContext,
  materializeTurnAttachments,
  uploadAttachmentFile,
  type FailedAttachment,
  type MaterializedAttachment,
} from './attachments.js';

export type BotProgressKind = 'thinking' | 'status' | 'tool_call';

export interface BotTurn {
  roomId: string;
  messageId: string;
  text: string;
  fromName: string;
  fromKind: string;
  duty: string;
  botName: string;
  /** Configured model from the DB bot definition; undefined = default. */
  model?: string;
  transcript: string;
  roster: string;
  correlationId: string;
  token: string;
  httpUrl: string;
  /** Files attached to the inbound message (metadata only). */
  attachments: AttachmentRef[];
  /**
   * Inbound attachments downloaded into `<workdir>/attachments/`
   * by the SDK (empty unless startBot got a workdir). Local paths
   * in filename order — read them directly, never post them.
   */
  attachmentFiles: MaterializedAttachment[];
  attachmentPaths: string[];
  attachmentFailures: FailedAttachment[];
  /** Prompt-ready context naming attachmentPaths/failures; '' if none. */
  attachmentContext: string;
  /**
   * Download one inbound attachment's bytes (this bot is a room member,
   * so the server serves them). Accepts the ref from `turn.attachments`
   * or a bare attachment id.
   */
  downloadAttachment: (
    attachment: string | AttachmentRef,
  ) => Promise<DownloadedAttachment>;
  /**
   * Upload a file to this room. Return `{ text, attachmentIds: [ref.id] }`
   * from the reply method to attach it to the public reply.
   */
  uploadAttachment: (input: UploadAttachmentInput) => Promise<AttachmentRef>;
  progress: (event: {
    kind: BotProgressKind;
    text: string;
    data?: Record<string, unknown>;
  }) => void;
}

/** A public reply with files: ids from `turn.uploadAttachment(...)`. */
export interface BotReply {
  text: string;
  attachmentIds?: string[];
}

export type ReplyMethod = (
  turn: BotTurn,
) => string | BotReply | void | Promise<string | BotReply | void>;
export type BotStart = () => void | Promise<void>;

export interface StartBotInput {
  /** Optional duty string. Empty or omitted uses the server duty. */
  duty?: string;
  reply: ReplyMethod;
  runtime?: BotRuntimeIdentity;
  /** Special bots only. One fixed extra behavior. */
  start?: BotStart;
  token?: string;
  /**
   * HTTP origin of the Chatao server. WebSocket URL is derived from this.
   * Required here or via CHATAO_URL — there is no default.
   */
  url?: string;
  httpUrl?: string;
  roomId?: string;
  roomIds?: string[];
  /**
   * Bot workdir. When set, the SDK downloads inbound attachments
   * into `<workdir>/attachments/` before each turn and exposes
   * their paths on the turn. Reply media path lines are uploaded
   * and attached transparently either way.
   */
  workdir?: string;
}

export interface RunningBot {
  rooms: string[];
  /** Display name from the server bots row, available after connect. */
  botName: string;
  stop(): void;
}

export interface AutoActSnapshot {
  botId: string;
  autoAct: 'mention' | 'always';
  roomPolicy: MessageNewPayload['roomAutoActPolicy'];
}

/** True when chatao already decided this bot should act on the message. */
export function botShouldAct(
  snapshot: AutoActSnapshot,
  payload: MessageNewPayload,
): boolean {
  const { message, collaborationDepth, autoActContext, roomAutoActPolicy } =
    payload;
  const roomPolicy = roomAutoActPolicy ?? snapshot.roomPolicy;
  const decision = shouldAutoAct({
    botId: snapshot.botId,
    sender: message.sender,
    text: message.text,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    botAutoAct: snapshot.autoAct,
    ...(roomPolicy ? { roomPolicy } : {}),
    ...(autoActContext ? { autoActContext } : {}),
  });
  return decision.act;
}

export function dutyTextForModel(
  duty: string | undefined,
  serverDuty: string,
): string {
  const written = duty?.trim() ?? '';
  if (written) return written;
  return serverDuty.trim() || 'No standing duty is set on the server.';
}

export function publicReplyText(raw: string | void): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Normalize a reply method's return. `null` = stay silent: no text and
 * no attachments. Attachments alone (empty text) still post.
 */
export function normalizeBotReply(
  raw: string | BotReply | void,
): { text: string; attachmentIds: string[] } | null {
  if (typeof raw === 'string' || raw == null) {
    const text = publicReplyText(raw ?? undefined);
    return text ? { text, attachmentIds: [] } : null;
  }
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const attachmentIds = Array.isArray(raw.attachmentIds)
    ? raw.attachmentIds.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  return text || attachmentIds.length ? { text, attachmentIds } : null;
}

function requireToken(explicit?: string): string {
  const token = explicit?.trim() || process.env.CHATAO_BOT_TOKEN?.trim();
  if (!token) throw new Error('CHATAO_BOT_TOKEN is required');
  return token;
}

function resolveHttpUrl(explicitUrl?: string, explicitHttp?: string): string {
  const url =
    explicitHttp?.replace(/\/$/, '') ||
    explicitUrl?.replace(/\/$/, '') ||
    process.env.CHATAO_URL?.replace(/\/$/, '');
  if (!url) {
    throw new Error(
      'CHATAO_URL is required (or pass url/httpUrl to startBot). ' +
        'Set it in the environment (launch script / .env). There is no default.',
    );
  }
  return url;
}

function resolveRoomIds(input: StartBotInput): string[] {
  if (input.roomIds?.length) return input.roomIds;
  const roomId = input.roomId?.trim() || process.env.CHATAO_ROOM_ID?.trim();
  return roomId ? [roomId] : [];
}

function buildTurn(
  bot: ChataoBot,
  message: RoomMessage,
  duty: string,
  taskId: string,
): BotTurn {
  const model = bot.getServerModel();
  return {
    roomId: message.roomId,
    messageId: message.id,
    text: message.text,
    fromName: message.sender.displayName ?? message.sender.id,
    fromKind: message.sender.kind,
    duty,
    botName: bot.getDisplayName(),
    ...(model ? { model } : {}),
    transcript: bot.buildRoomTranscriptPrompt(message.roomId, {
      latestMessageId: message.id,
      excludeLatest: true,
    }),
    roster: bot.buildRoomCollaborationPrompt(message.roomId),
    correlationId: taskId,
    token: bot.config.botToken,
    httpUrl: bot.config.httpUrl,
    attachments: message.attachments ?? [],
    attachmentFiles: [],
    attachmentPaths: [],
    attachmentFailures: [],
    attachmentContext: '',
    downloadAttachment: (attachment) => bot.downloadAttachment(attachment),
    uploadAttachment: (input) => bot.uploadAttachment(message.roomId, input),
    progress: (event) => {
      bot.publishEvent({
        roomId: message.roomId,
        kind: event.kind,
        summary:
          event.text.length > 160 ? `…${event.text.slice(-160)}` : event.text,
        taskId,
        correlationId: taskId,
        ...(event.data ? { data: event.data } : {}),
      });
    },
  };
}

async function sendPublicReply(
  bot: ChataoBot,
  message: RoomMessage,
  reply: { text: string; attachmentIds: string[] },
): Promise<void> {
  try {
    await bot.sendMessageAndWait({
      roomId: message.roomId,
      text: reply.text,
      ...(reply.attachmentIds.length ? { attachmentIds: reply.attachmentIds } : {}),
      replyToMessageId: message.id,
      correlationId: message.correlationId ?? message.id,
    });
  } catch (err) {
    if (isReplyAlreadySent(err)) return;
    throw err;
  }
}

async function runTurn(
  bot: ChataoBot,
  input: StartBotInput,
  payload: MessageNewPayload,
): Promise<void> {
  const { message } = payload;
  const duty = dutyTextForModel(input.duty, bot.getDuty());
  const taskId = message.correlationId ?? message.id;
  const turn = buildTurn(bot, message, duty, taskId);
  try {
    if (input.workdir && turn.attachments.length) {
      const materialized = await materializeTurnAttachments(
        turn.attachments,
        input.workdir,
        turn.downloadAttachment,
      );
      turn.attachmentFiles = materialized.files;
      turn.attachmentPaths = materialized.files.map((f) => f.filePath);
      turn.attachmentFailures = materialized.failures;
      turn.attachmentContext = attachmentPromptContext(materialized);
    }
    const raw = await input.reply(turn);
    const rawText = typeof raw === 'string' ? raw : raw?.text ?? '';
    const media = rawText.trim()
      ? await attachReplyMedia({
          text: rawText,
          upload: (filePath) =>
            uploadAttachmentFile(
              bot.config.httpUrl,
              bot.config.botToken,
              message.roomId,
              filePath,
            ),
        })
      : rawText;
    const withMedia =
      typeof media === 'string'
        ? raw && typeof raw === 'object'
          ? { ...raw, text: media }
          : media
        : {
            text: media.text,
            attachmentIds: [
              ...(raw && typeof raw === 'object' ? raw.attachmentIds ?? [] : []),
              ...media.attachmentIds,
            ],
          };
    const reply = normalizeBotReply(withMedia);
    if (!reply) {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: 'Stayed silent (empty reply)',
        taskId,
        correlationId: taskId,
        data: { silent: true },
      });
      return;
    }
    await sendPublicReply(bot, message, reply);
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'completed',
      summary: 'Replied',
      taskId,
      correlationId: taskId,
      data: { chars: reply.text.length, attachments: reply.attachmentIds.length },
    });
  } catch (err) {
    if (isReplyAlreadySent(err)) return;
    console.error('[chatao-sdk] turn failed', err);
    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'failed',
        summary: err instanceof Error ? err.message : String(err),
        taskId,
        correlationId: taskId,
        data: { code: 'turn_failed' },
      });
    } catch {
      // Socket may already be closing.
    }
  }
}

/**
 * Start a bot. The SDK decides whether to reply, queues turns, and sends.
 * The bot reply method calls its own model.
 */
export async function startBot(input: StartBotInput): Promise<RunningBot> {
  if (typeof input.reply !== 'function') {
    throw new Error('startBot requires a reply method');
  }
  if (input.duty !== undefined && typeof input.duty !== 'string') {
    throw new Error('startBot duty must be a string');
  }

  const token = requireToken(input.token);
  const httpUrl = resolveHttpUrl(input.url, input.httpUrl);
  const wsUrl = wsUrlFromHttpUrl(httpUrl);
  const roomIds = resolveRoomIds(input);

  const bot = new ChataoBot({
    wsUrl,
    httpUrl,
    botToken: token,
    ...(input.runtime ? { runtime: input.runtime } : {}),
    ...(roomIds.length ? { roomIds } : {}),
  });

  const turnQueue = new RoomTurnQueue();

  bot.on('messageNew', async (_envelope, payload) => {
    const botId = bot.getBotId();
    if (!botId || !payload.message) return;
    const roomId = payload.message.roomId;
    const act = botShouldAct(
      {
        botId,
        autoAct: bot.getAutoAct(),
        roomPolicy:
          payload.roomAutoActPolicy ?? bot.roomContext.getRoomAutoAct(roomId),
      },
      payload,
    );
    if (!act) {
      if (process.env.CHATAO_DEBUG === '1') {
        console.log('[chatao-sdk] skip auto-act');
      }
      return;
    }
    try {
      bot.acknowledgeWake(roomId, payload.message.id);
    } catch {
      // Socket closing; the queued turn will fail on its own publish.
    }
    await turnQueue.enqueue(roomId, () => runTurn(bot, input, payload));
  });

  bot.on('error', (payload) => {
    console.error('[chatao-sdk] protocol error', payload.code, payload.message);
  });

  bot.start();
  await bot.waitUntilConnected();

  const rooms = bot.getDesiredRooms();
  if (rooms.length === 0) {
    console.warn(
      '[chatao-sdk] No durable memberships and no CHATAO_ROOM_ID — invite the bot into a room or set CHATAO_ROOM_ID',
    );
  }
  console.log(
    `[chatao-sdk] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()} rooms=${rooms.join(',') || '(none)'} dutyChars=${dutyTextForModel(input.duty, bot.getDuty()).length}`,
  );

  if (input.start) await input.start();

  return {
    rooms,
    botName: bot.getDisplayName(),
    stop() {
      bot.stop();
    },
  };
}
