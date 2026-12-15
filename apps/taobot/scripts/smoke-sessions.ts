/**
 * Phase 4 — BotSession + Echo resume smoke.
 *
 * Proves:
 * 1. Echo publishes Runtime Events (event.new) separate from Room Messages
 * 2. BotSession lastSeenMessageId is persisted via PUT /api/bots/me/sessions/:roomId
 * 3. After taobot restart, Echo does NOT re-reply to the prior mention
 * 4. A new mention still gets a public reply (session resume works)
 *
 * Usage (server must be running):
 *   npm run smoke:sessions -w @chatao/taobot
 */
import {
  MessageTypes,
  type Envelope,
  type EventNewPayload,
  type MessageNewPayload,
  type RoomJoinedPayload,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { loadConfig } from '../src/config.js';
import { TaobotClient } from '../src/client.js';
import { attachEchoBot } from '../src/echo.js';
import { BotSessionStore } from '../src/sessions.js';

const BASE = process.env.CHATAO_URL ?? 'http://127.0.0.1:8787';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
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
  timeoutMs = 15_000,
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
        // ignore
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

function startEcho(botToken: string, roomId: string): {
  client: TaobotClient;
  ready: Promise<void>;
} {
  process.env.CHATAO_BOT_TOKEN = botToken;
  process.env.CHATAO_ROOM_ID = roomId;
  process.env.CHATAO_BOT_NAME = 'Echo';
  process.env.ECHO_TEXT_MENTION = '0';

  const config = loadConfig();
  const client = new TaobotClient(config);
  attachEchoBot(client);

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Echo room.join timeout')), 15_000);
    client.on('roomJoined', (info) => {
      if (info.roomId === roomId) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  client.start();
  return { client, ready };
}

async function mentionEcho(
  humanWs: WebSocket,
  roomId: string,
  botId: string,
  tag: string,
): Promise<{ humanMessageId: string; echoReply: Envelope<string, MessageNewPayload> }> {
  const mentionText = `Hey @Echo, session smoke ${tag}`;
  const echoReply = waitForType<MessageNewPayload>(
    humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.id === botId && msg.payload.message.text.includes(tag),
  );
  const humanNew = waitForType<MessageNewPayload>(
    humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.kind === 'user' &&
      msg.payload.message.text.includes(tag),
  );

  humanWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId,
          text: mentionText,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: botId,
              kind: 'bot',
              displayName: 'Echo',
              range: { start: 4, end: 9 },
            },
          ],
        },
        { roomId },
      ),
    ),
  );

  const [humanMsg, reply] = await Promise.all([humanNew, echoReply]);
  return { humanMessageId: humanMsg.payload.message.id, echoReply: reply };
}

async function main(): Promise<void> {
  await waitForHealth();
  const suffix = Date.now().toString(36);

  const human = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: {
      username: `sess_human_${suffix}`,
      password: 'pass1234',
      displayName: 'SessionHuman',
    },
  });

  const { room } = await api<{ room: { id: string } }>('/api/rooms', {
    token: human.sessionToken,
    body: { name: `Session Smoke ${suffix}` },
  });
  await api(`/api/rooms/${room.id}/join`, { token: human.sessionToken, body: {} });

  const created = await api<{ bot: { id: string }; token: string }>('/api/bots', {
    token: human.sessionToken,
    body: {
      name: 'Echo',
      role: 'echo',
      description: 'Phase 4 session smoke',
      capabilities: ['echo'],
    },
  });

  const humanWs = await connectUserWs(human.sessionToken);
  const collectedEvents: EventNewPayload[] = [];
  humanWs.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString('utf8')) as Envelope<string, EventNewPayload>;
      if (msg.type === MessageTypes.EventNew) collectedEvents.push(msg.payload);
    } catch {
      // ignore
    }
  });

  humanWs.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 50 })),
  );
  await waitForType<RoomJoinedPayload>(humanWs, MessageTypes.RoomJoined);

  // --- Pass 1: first Echo process ---
  const pass1 = startEcho(created.token, room.id);
  await pass1.client.waitUntilConnected();
  await pass1.ready;
  // Allow session load / catch-up to settle on empty room.
  await delay(200);

  const thinkingWait = waitForType<EventNewPayload>(
    humanWs,
    MessageTypes.EventNew,
    (msg) =>
      msg.payload.actor.id === created.bot.id && msg.payload.kind === 'thinking',
  );

  const tag1 = `${suffix}-a`;
  const first = await mentionEcho(humanWs, room.id, created.bot.id, tag1);
  const thinking = await thinkingWait;

  if (thinking.payload.kind !== 'thinking') {
    throw new Error('Expected thinking runtime event');
  }

  const store = new BotSessionStore(BASE, created.token);
  // Brief wait for async session upsert after reply.
  await delay(300);
  const session1 = await store.get(room.id);
  if (!session1?.lastSeenMessageId) {
    throw new Error(`Expected BotSession lastSeen after first reply, got ${JSON.stringify(session1)}`);
  }
  if (session1.lastSeenMessageId !== first.humanMessageId) {
    throw new Error(
      `lastSeen expected ${first.humanMessageId}, got ${session1.lastSeenMessageId}`,
    );
  }

  const messagesAfterFirst = await api<{
    messages: Array<{ id: string; sender: { id: string }; text: string }>;
  }>(`/api/rooms/${room.id}/messages?limit=50`, { token: human.sessionToken });
  const echoCount1 = messagesAfterFirst.messages.filter((m) => m.sender.id === created.bot.id)
    .length;
  if (echoCount1 !== 1) {
    throw new Error(`Expected 1 Echo message after first pass, got ${echoCount1}`);
  }

  pass1.client.stop();
  await delay(400);

  // --- Pass 2: restart Echo, prove no re-reply, then new mention ---
  const pass2 = startEcho(created.token, room.id);
  await pass2.client.waitUntilConnected();
  await pass2.ready;
  // Catch-up must not emit a duplicate reply for tag1.
  await delay(800);

  const messagesAfterRestart = await api<{
    messages: Array<{ id: string; sender: { id: string }; text: string }>;
  }>(`/api/rooms/${room.id}/messages?limit=50`, { token: human.sessionToken });
  const echoCountRestart = messagesAfterRestart.messages.filter(
    (m) => m.sender.id === created.bot.id,
  ).length;
  if (echoCountRestart !== 1) {
    throw new Error(
      `Restart re-acted on prior mention — expected still 1 Echo message, got ${echoCountRestart}`,
    );
  }

  const tag2 = `${suffix}-b`;
  const second = await mentionEcho(humanWs, room.id, created.bot.id, tag2);
  await delay(300);

  const session2 = await store.get(room.id);
  if (!session2?.lastSeenMessageId || session2.lastSeenMessageId !== second.humanMessageId) {
    throw new Error(
      `Expected lastSeen updated to ${second.humanMessageId}, got ${JSON.stringify(session2)}`,
    );
  }

  const messagesFinal = await api<{
    messages: Array<{ id: string; sender: { id: string }; text: string }>;
  }>(`/api/rooms/${room.id}/messages?limit=50`, { token: human.sessionToken });
  const echoCountFinal = messagesFinal.messages.filter((m) => m.sender.id === created.bot.id)
    .length;
  if (echoCountFinal !== 2) {
    throw new Error(`Expected 2 Echo messages after second mention, got ${echoCountFinal}`);
  }

  const runtimeEventsFromEcho = collectedEvents.filter((e) => e.actor.id === created.bot.id);
  if (!runtimeEventsFromEcho.some((e) => e.kind === 'thinking')) {
    throw new Error('Expected at least one thinking event on Runtime Event stream');
  }
  // Ensure events are not in message history.
  if (messagesFinal.messages.some((m) => m.text.toLowerCase().includes('echo validating'))) {
    throw new Error('Runtime event summary leaked into Room Message history');
  }

  humanWs.close();
  pass2.client.stop();

  console.log('SMOKE OK — Echo BotSession lastSeen persisted and resumed after restart');
  console.log(`  room=${room.id}`);
  console.log(`  botId=${created.bot.id}`);
  console.log(`  lastSeenPass1=${session1.lastSeenMessageId}`);
  console.log(`  lastSeenPass2=${session2.lastSeenMessageId}`);
  console.log(`  echoMessages=${echoCountFinal}`);
  console.log(`  runtimeEvents=${runtimeEventsFromEcho.length}`);
  console.log(`  firstReply=${JSON.stringify(first.echoReply.payload.message.text)}`);
  console.log(`  secondReply=${JSON.stringify(second.echoReply.payload.message.text)}`);
}

await main();
