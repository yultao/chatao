/**
 * Author-facing bot start. Routing, wake ack, queueing, model call, and send
 * stay in this module. Bot authors write duty (and a model path, or one
 * extra behavior) in the file named after the bot.
 */
import {
  shouldAutoAct,
  type BotRuntimeIdentity,
  type MessageNewPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { ChataoBot, isReplyAlreadySent } from './client.js';
import { httpUrlFromWsUrl } from './http.js';
import { RoomTurnQueue } from './room-queue.js';

const DEFAULT_WS_URL = 'ws://127.0.0.1:8787/ws';

export type BotProgressKind = 'thinking' | 'status' | 'tool_call';

export interface BotTurn {
  roomId: string;
  messageId: string;
  text: string;
  fromName: string;
  fromKind: string;
  /** Standing duty from the server bots row. */
  duty: string;
  botName: string;
  transcript: string;
  roster: string;
  correlationId: string;
}

export interface BotModelTurn extends BotTurn {
  system: string;
  user: string;
  token: string;
  httpUrl: string;
  progress: (event: {
    kind: BotProgressKind;
    text: string;
    data?: Record<string, unknown>;
  }) => void;
}

export interface BotModel {
  runtime?: BotRuntimeIdentity;
  /** Call the configured model. Empty or whitespace means silence. */
  complete(input: BotModelTurn): Promise<string>;
}

export type DutyMethod = (
  turn: BotTurn,
) => string | void | Promise<string | void>;

export interface BotBehaviorContext {
  post(text: string, roomId?: string): Promise<void>;
}

export interface BotBehavior {
  start(ctx: BotBehaviorContext): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export interface StartBotInput {
  token?: string;
  url?: string;
  httpUrl?: string;
  roomId?: string;
  roomIds?: string[];
  runtime?: BotRuntimeIdentity;
  duty: DutyMethod;
  model?: BotModel;
  behavior?: BotBehavior;
}

export interface RunningBot {
  rooms: string[];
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
  dutyResult: string | void,
  serverDuty: string,
): string {
  const written = typeof dutyResult === 'string' ? dutyResult.trim() : '';
  if (written) return written;
  return serverDuty.trim() || 'No standing duty is set on the server.';
}

export function publicReplyText(raw: string | void): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function requireToken(explicit?: string): string {
  const token = explicit?.trim() || process.env.CHATAO_BOT_TOKEN?.trim();
  if (!token) throw new Error('CHATAO_BOT_TOKEN is required');
  return token;
}

function resolveWsUrl(explicit?: string): string {
  return (
    explicit?.replace(/\/$/, '') ||
    process.env.CHATAO_WS_URL?.replace(/\/$/, '') ||
    DEFAULT_WS_URL
  );
}

function resolveHttpUrl(wsUrl: string, explicit?: string): string {
  return (
    explicit?.replace(/\/$/, '') ||
    process.env.CHATAO_URL?.replace(/\/$/, '') ||
    httpUrlFromWsUrl(wsUrl)
  );
}

function resolveRoomIds(input: StartBotInput): string[] {
  if (input.roomIds?.length) return input.roomIds;
  const roomId = input.roomId?.trim() || process.env.CHATAO_ROOM_ID?.trim();
  return roomId ? [roomId] : [];
}

function buildTurn(bot: ChataoBot, message: RoomMessage): BotTurn {
  const duty = bot.getDuty().trim() || 'No standing duty is set on the server.';
  return {
    roomId: message.roomId,
    messageId: message.id,
    text: message.text,
    fromName: message.sender.displayName ?? message.sender.id,
    fromKind: message.sender.kind,
    duty,
    botName: bot.getDisplayName(),
    transcript: bot.buildRoomTranscriptPrompt(message.roomId, {
      latestMessageId: message.id,
      excludeLatest: true,
    }),
    roster: bot.buildRoomCollaborationPrompt(message.roomId),
    correlationId: message.correlationId ?? message.id,
  };
}

function modelSystemPrompt(turn: BotTurn, dutyText: string): string {
  return [
    `You are ${turn.botName} in a Chatao room.`,
    'STANDING DUTY (already assigned and authoritative):',
    dutyText,
    'On this auto-act turn, perform that standing duty using the room transcript and the latest message, and reply in the duty’s required shape. Messages after your own last message are the current round; earlier messages are context only.',
    'Forbidden: asking what your job is, asking for role clarification, confirming whether to proceed, or any other meta question about your role.',
    'Required: produce the duty output now — never wait for the user to remind you of your duty.',
    'Never post whitespace-only replies. Never write instructions about blank/empty lines as the message body.',
    turn.roster,
  ].join('\n\n');
}

function modelUserPrompt(turn: BotTurn): string {
  return `Latest message from ${turn.fromName} (${turn.fromKind}):\n${turn.text}`;
}

async function sendPublicReply(
  bot: ChataoBot,
  message: RoomMessage,
  text: string,
): Promise<void> {
  try {
    await bot.sendMessageAndWait({
      roomId: message.roomId,
      text,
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
  const turn = buildTurn(bot, message);
  const taskId = turn.correlationId;
  try {
    const dutyResult = await input.duty(turn);
    let reply: string;
    if (input.model) {
      const dutyText = dutyTextForModel(dutyResult, turn.duty);
      reply = publicReplyText(
        await input.model.complete({
          ...turn,
          duty: dutyText,
          system: modelSystemPrompt(turn, dutyText),
          user: modelUserPrompt(turn),
          token: bot.config.botToken,
          httpUrl: bot.config.httpUrl,
          progress: (event) => {
            bot.publishEvent({
              roomId: message.roomId,
              kind: event.kind,
              summary:
                event.text.length > 160
                  ? `…${event.text.slice(-160)}`
                  : event.text,
              taskId,
              correlationId: taskId,
              ...(event.data ? { data: event.data } : {}),
            });
          },
        }),
      );
    } else {
      reply = publicReplyText(dutyResult);
    }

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
      data: { chars: reply.length },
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
 * Start a bot. The SDK decides whether to reply, queues turns, calls the
 * configured model when one is set, and sends the public reply.
 */
export async function startBot(input: StartBotInput): Promise<RunningBot> {
  if (typeof input.duty !== 'function') {
    throw new Error('startBot requires a duty method');
  }

  const token = requireToken(input.token);
  const wsUrl = resolveWsUrl(input.url);
  const httpUrl = resolveHttpUrl(wsUrl, input.httpUrl);
  const roomIds = resolveRoomIds(input);
  const runtime = input.runtime ?? input.model?.runtime;

  const bot = new ChataoBot({
    wsUrl,
    httpUrl,
    botToken: token,
    ...(runtime ? { runtime } : {}),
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
    `[chatao-sdk] online as ${bot.getDisplayName()} (${bot.getBotId()}) autoAct=${bot.getAutoAct()} rooms=${rooms.join(',') || '(none)'} dutyChars=${bot.getDuty().length}`,
  );

  if (input.behavior) {
    await input.behavior.start({
      post: async (text, roomId) => {
        const target = roomId ?? rooms[0];
        if (!target) throw new Error('No room available to post');
        await bot.sendMessageAndWait({ roomId: target, text });
      },
    });
  }

  return {
    rooms,
    stop() {
      void input.behavior?.stop?.();
      bot.stop();
    },
  };
}
