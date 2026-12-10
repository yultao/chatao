/**
 * OpenAI stream-bot smoke.
 *
 * Default path (no OPENAI_API_KEY / no OPENAI_SMOKE_LIVE):
 *   mock Completions stream → event.publish status deltas → message.send
 *
 * Live path (OPENAI_API_KEY + OPENAI_SMOKE_LIVE=1):
 *   real OpenAI-compatible stream.
 *
 * If the server is unreachable: exit 0 with an honest SKIP.
 *
 * Usage (server must be running for the live path):
 *   npm run smoke -w @chatao/openai-stream-bot-example
 */
import {
  MessageTypes,
  type Envelope,
  type EventNewPayload,
  type MessageNewPayload,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import { ChataoBot, shouldAutoAct } from '@chatao/sdk';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { createOpenAiStreamer } from '../src/stream.js';

const BASE = process.env.CHATAO_URL ?? 'http://127.0.0.1:8787';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const init: RequestInit = {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
  };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${BASE}${path}`, init);
  const json = (await res.json()) as T & { error?: string; message?: string };
  if (!res.ok) {
    throw new Error(`${opts.method ?? 'GET'} ${path} → ${res.status} ${JSON.stringify(json)}`);
  }
  return json;
}

function envelope(type: string, payload: unknown, extra?: { roomId?: string }): Envelope {
  return {
    id: randomUUID(),
    type: type as Envelope['type'],
    timestamp: new Date().toISOString(),
    payload,
    ...(extra?.roomId ? { roomId: extra.roomId } : {}),
  };
}

function connectUserWs(token: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(token)}`);
    const timer = setTimeout(() => reject(new Error('WS connect timeout')), 5_000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForType<T>(
  ws: WebSocket,
  type: string,
  predicate?: (msg: Envelope<string, T>) => boolean,
  timeoutMs = 20_000,
): Promise<Envelope<string, T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${type}`));
    }, timeoutMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, T>;
        if (msg.type === type && (!predicate || predicate(msg))) {
          cleanup();
          resolve(msg);
        }
        if (msg.type === MessageTypes.Error) {
          cleanup();
          reject(
            new Error(`Server error while waiting for ${type}: ${JSON.stringify(msg.payload)}`),
          );
        }
      } catch {
        // ignore non-json
      }
    }

    function cleanup() {
      clearTimeout(timer);
      ws.off('message', onMessage);
    }

    ws.on('message', onMessage);
  });
}

async function serverReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3_000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (!(await serverReachable())) {
    console.log(
      'SKIP: Chatao server not reachable at',
      BASE,
      '— start with `npm run dev:server` then re-run smoke:openai-stream',
    );
    return;
  }

  const wantLive =
    process.env.OPENAI_SMOKE_LIVE === '1' && Boolean(process.env.OPENAI_API_KEY?.trim());
  if (!wantLive) {
    process.env.OPENAI_MOCK = '1';
    console.log('Using mock OpenAI stream (set OPENAI_API_KEY + OPENAI_SMOKE_LIVE=1 for live)');
  } else {
    console.log('Using live OpenAI stream');
  }

  const tag = `stream-${randomUUID().slice(0, 8)}`;
  const user = await api<{ sessionToken: string; user: { id: string; displayName?: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        username: `u_${tag}`,
        password: 'smoke-stream-pass',
        displayName: 'Stream Smoke',
      },
    },
  );

  const room = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `OpenAI Stream ${tag}` },
  });

  const created = await api<{
    bot: { id: string; displayName?: string };
    token: string;
  }>('/api/bots', {
    method: 'POST',
    token: user.sessionToken,
    body: { name: `OpenAiSmoke_${tag}`, capabilities: ['openai', 'stream'] },
  });

  await api(`/api/rooms/${room.room.id}/bots`, {
    method: 'POST',
    token: user.sessionToken,
    body: { botId: created.bot.id },
  });

  const userWs = await connectUserWs(user.sessionToken);
  userWs.send(
    JSON.stringify(
      envelope(MessageTypes.RoomJoin, { roomId: room.room.id, historyLimit: 20 }, {
        roomId: room.room.id,
      }),
    ),
  );
  await waitForType<RoomJoinedPayload>(
    userWs,
    MessageTypes.RoomJoined,
    (m) => m.payload.roomId === room.room.id,
  );

  // Collect stream status events while the bot runs.
  const streamStatuses: EventNewPayload[] = [];
  userWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString('utf8')) as Envelope<string, EventNewPayload>;
      if (
        msg.type === MessageTypes.EventNew &&
        msg.payload.actor.id === created.bot.id &&
        msg.payload.kind === 'status' &&
        msg.payload.data?.stream === true
      ) {
        streamStatuses.push(msg.payload);
      }
    } catch {
      // ignore
    }
  });

  const { mode, model } = createOpenAiStreamer();
  const bot = new ChataoBot({
    wsUrl: `${WS_BASE}/ws`,
    httpUrl: BASE,
    botToken: created.token,
    botName: created.bot.displayName ?? `OpenAiSmoke_${tag}`,
    botDescription: 'smoke openai-stream-bot',
    capabilities: ['openai', 'stream'],
    // No roomIds — auto-join durable membership from invite.
  });

  // Inline handler mirrors examples/openai-stream-bot/src/index.ts (mock/live stream).
  const streamer = createOpenAiStreamer();
  bot.on('messageNew', async (_env, payload: MessageNewPayload) => {
    const botId = bot.getBotId();
    if (!botId) return;
    const { message, collaborationDepth } = payload;
    const decision = shouldAutoAct({
      botId,
      sender: message.sender,
      ...(message.mentions ? { mentions: message.mentions } : {}),
      ...(collaborationDepth !== undefined ? { collaborationDepth } : {}),
    });
    if (!decision.act) return;

    const taskId = message.correlationId ?? message.id;
    bot.publishEvent({
      roomId: message.roomId,
      kind: 'thinking',
      summary: 'Smoke streaming…',
      taskId,
      correlationId: taskId,
      data: { stream: true, mode: streamer.mode, model: streamer.model },
    });

    let finalText = '';
    for await (const chunk of streamer.stream({ userText: message.text })) {
      finalText = chunk.text;
      if (chunk.done) break;
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'status',
        summary: finalText.length > 160 ? `…${finalText.slice(-160)}` : finalText,
        taskId,
        correlationId: taskId,
        data: {
          stream: true,
          stream_delta: chunk.delta,
          text: finalText,
          mode: streamer.mode,
        },
      });
    }

    await bot.sendMessageAndWait({
      roomId: message.roomId,
      text: finalText.trim() || 'empty',
      replyToMessageId: message.id,
      correlationId: taskId,
    });
    try {
      bot.publishEvent({
        roomId: message.roomId,
        kind: 'completed',
        summary: 'Smoke done',
        taskId,
        correlationId: taskId,
      });
    } catch {
      // Socket may already be closing in smoke teardown.
    }
  });

  bot.start();
  await bot.waitUntilConnected();
  await delay(400);

  const rooms = bot.getDesiredRooms();
  if (!rooms.includes(room.room.id)) {
    throw new Error(`Expected auto-join of ${room.room.id}, got ${rooms.join(',')}`);
  }

  const botLabel = created.bot.displayName ?? 'OpenAiSmoke';
  const mentionText = `Hey @${botLabel}, please stream a short hello (${tag})`;
  const at = mentionText.indexOf(`@${botLabel}`);

  const replyWait = waitForType<MessageNewPayload>(
    userWs,
    MessageTypes.MessageNew,
    (m) =>
      m.payload.message.sender.id === created.bot.id &&
      m.payload.message.text.includes(tag),
    25_000,
  );
  const completedWait = waitForType<EventNewPayload>(
    userWs,
    MessageTypes.EventNew,
    (m) =>
      m.payload.actor.id === created.bot.id && m.payload.kind === 'completed',
    25_000,
  );

  userWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.room.id,
          text: mentionText,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: created.bot.id,
              kind: 'bot' as const,
              displayName: botLabel,
              range: { start: at, end: at + botLabel.length + 1 },
            },
          ],
        },
        { roomId: room.room.id },
      ),
    ),
  );

  const [reply] = await Promise.all([replyWait, completedWait]);
  if (!streamStatuses.length) {
    throw new Error('Expected at least one streaming status event.publish / event.new');
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode,
        model,
        streamStatusEvents: streamStatuses.length,
        replyPreview: reply.payload.message.text.slice(0, 120),
        autoJoinedRoom: room.room.id,
      },
      null,
      2,
    ),
  );

  await delay(100);
  bot.stop();
  userWs.close();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
