/**
 * Membership auto-join smoke:
 * 1. Invite bot into a room (durable membership)
 * 2. Start bot WITHOUT CHATAO_ROOM_ID → discovers membership → room.join
 * 3. Human @mentions bot → bot replies
 * 4. Stop bot, start again without ROOM_ID → rejoins → replies again
 *
 * Usage (server must be running):
 *   npm run smoke:auto-join -w @chatao/taobot
 */
import {
  MessageTypes,
  type Envelope,
  type MessageNewPayload,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { loadConfig } from '../src/config.js';
import { TaobotClient } from '../src/client.js';
import { attachEchoBot } from '../src/echo.js';

const BASE = process.env.CHATAO_URL ?? 'http://127.0.0.1:8787';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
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
  timeoutMs = 12_000,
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

async function waitForHealth(retries = 40): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await delay(250);
  }
  throw new Error(`Server not reachable at ${BASE}`);
}

async function startEchoWithoutRoomId(botToken: string): Promise<TaobotClient> {
  delete process.env.CHATAO_ROOM_ID;
  delete process.env.CHATAO_ROOM_IDS;
  process.env.CHATAO_BOT_TOKEN = botToken;
  process.env.CHATAO_BOT_NAME = 'Echo';
  process.env.CHATAO_BOT_ROLE = 'echo';
  process.env.ECHO_TEXT_MENTION = '0';

  const config = loadConfig();
  if (config.roomIds.length !== 0) {
    throw new Error(`expected empty roomIds without CHATAO_ROOM_ID, got ${config.roomIds.join(',')}`);
  }
  const client = new TaobotClient(config);
  attachEchoBot(client);
  client.start();
  await client.waitUntilConnected(20_000);
  return client;
}

async function mentionAndAwaitReply(opts: {
  humanWs: WebSocket;
  roomId: string;
  botId: string;
  tag: string;
}): Promise<string> {
  const mentionText = `Hey @Echo auto-join ${opts.tag}`;
  const echoReply = waitForType<MessageNewPayload>(
    opts.humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.id === opts.botId &&
      msg.payload.message.text.includes(opts.tag),
  );

  opts.humanWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: opts.roomId,
          text: mentionText,
          mentions: [
            {
              id: opts.botId,
              kind: 'bot',
              displayName: 'Echo',
              range: { start: 4, end: 9 },
            },
          ],
          clientMessageId: randomUUID(),
        },
        { roomId: opts.roomId },
      ),
    ),
  );

  const reply = await echoReply;
  return reply.payload.message.text;
}

async function main(): Promise<void> {
  await waitForHealth();
  const suffix = Date.now().toString(36);

  const { body: human } = await api<{
    user: { id: string };
    sessionToken: string;
  }>('/api/auth/register', {
    method: 'POST',
    body: {
      username: `aj_human_${suffix}`,
      password: 'pass1234',
      displayName: 'AutoJoinHuman',
    },
  });

  const { body: roomBody } = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    method: 'POST',
    token: human.sessionToken,
    body: { name: `AutoJoin Smoke ${suffix}` },
  });
  const roomId = roomBody.room.id;

  await api(`/api/rooms/${roomId}/join`, {
    method: 'POST',
    token: human.sessionToken,
    body: {},
  });

  const { body: created } = await api<{
    bot: { id: string };
    token: string;
  }>('/api/bots', {
    method: 'POST',
    token: human.sessionToken,
    body: {
      name: 'Echo',
      description: 'Auto-join smoke Echo',
      capabilities: ['echo'],
    },
  });
  const botId = created.bot.id;
  const botToken = created.token;

  // Invite only — no CHATAO_ROOM_ID for the bot process.
  const invited = await api<{ members: Array<{ id: string; kind: string }> }>(
    `/api/rooms/${roomId}/bots`,
    {
      method: 'POST',
      token: human.sessionToken,
      body: { botId },
    },
  );
  if (invited.status !== 201) {
    throw new Error(`invite failed: ${invited.status}`);
  }

  const meRooms = await api<{ rooms: Array<{ id: string; name: string }> }>(
    '/api/bots/me/rooms',
    { token: botToken },
  );
  if (meRooms.status !== 200) {
    throw new Error(`GET /api/bots/me/rooms → ${meRooms.status}`);
  }
  if (!meRooms.body.rooms.some((r) => r.id === roomId)) {
    throw new Error('invited room missing from GET /api/bots/me/rooms');
  }

  // --- Pass 1: start without ROOM_ID ---
  let client = await startEchoWithoutRoomId(botToken);
  if (!client.getDesiredRooms().includes(roomId)) {
    throw new Error(`pass1: desiredRooms missing ${roomId}: ${client.getDesiredRooms().join(',')}`);
  }

  const humanWs = await connectUserWs(human.sessionToken);
  const humanJoined = waitForType<RoomJoinedPayload>(humanWs, MessageTypes.RoomJoined);
  humanWs.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId, historyLimit: 10 }, { roomId })),
  );
  await humanJoined;

  const reply1 = await mentionAndAwaitReply({
    humanWs,
    roomId,
    botId,
    tag: `p1_${suffix}`,
  });
  console.log('pass1 reply:', reply1);

  // --- Pass 2: stop + restart without ROOM_ID ---
  client.stop();
  await delay(300);

  client = await startEchoWithoutRoomId(botToken);
  if (!client.getDesiredRooms().includes(roomId)) {
    throw new Error(`pass2: desiredRooms missing ${roomId}: ${client.getDesiredRooms().join(',')}`);
  }

  const reply2 = await mentionAndAwaitReply({
    humanWs,
    roomId,
    botId,
    tag: `p2_${suffix}`,
  });
  console.log('pass2 reply:', reply2);

  client.stop();
  humanWs.close();

  console.log('smoke-auto-join OK', { botId, roomId, reply1: true, reply2: true });
}

main().catch((err) => {
  console.error('smoke-auto-join FAILED', err);
  process.exit(1);
});
