/**
 * Phase 2 completion smoke:
 * Echo bot connects → joins room → human @mentions Echo → Echo posts public reply
 * visible to a human WS subscriber.
 *
 * Usage (server must be running):
 *   npm run smoke -w @chatao/taobot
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
  timeoutMs = 10_000,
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

async function main(): Promise<void> {
  await waitForHealth();
  const suffix = Date.now().toString(36);

  const human = await api<{ user: { id: string; displayName: string }; sessionToken: string }>(
    '/api/auth/register',
    {
      body: {
        username: `echo_human_${suffix}`,
        password: 'pass1234',
        displayName: 'EchoHuman',
      },
    },
  );

  const { room } = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    token: human.sessionToken,
    body: { name: `Echo Smoke ${suffix}` },
  });

  await api(`/api/rooms/${room.id}/join`, { token: human.sessionToken, body: {} });

  const created = await api<{
    bot: { id: string; displayName?: string };
    token: string;
  }>('/api/bots', {
    token: human.sessionToken,
    body: {
      name: 'Echo',
      role: 'echo',
      description: 'Phase 2 smoke Echo',
      capabilities: ['echo'],
    },
  });

  // Run Taobot/Echo in-process with the provisioned token + room.
  process.env.CHATAO_BOT_TOKEN = created.token;
  process.env.CHATAO_ROOM_ID = room.id;
  process.env.CHATAO_BOT_NAME = 'Echo';
  process.env.ECHO_TEXT_MENTION = '0';

  const config = loadConfig();
  const client = new TaobotClient(config);
  attachEchoBot(client);

  // Register before start to avoid missing room.joined from bootstrap.
  const echoJoined = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Echo room.join timeout')), 15_000);
    client.on('roomJoined', (info) => {
      if (info.roomId === room.id) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  client.start();
  await client.waitUntilConnected();
  await echoJoined;

  const humanWs = await connectUserWs(human.sessionToken);
  const humanJoined = waitForType<RoomJoinedPayload>(humanWs, MessageTypes.RoomJoined);
  humanWs.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 10 })),
  );
  await humanJoined;

  const mentionText = `Hey @Echo, validate this envelope ${suffix}`;
  const echoReply = waitForType<MessageNewPayload>(
    humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.id === created.bot.id &&
      msg.payload.message.text.includes(suffix),
  );

  humanWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.id,
          text: mentionText,
          clientMessageId: randomUUID(),
          mentions: [
            {
              id: created.bot.id,
              kind: 'bot',
              displayName: 'Echo',
              range: { start: 4, end: 9 },
            },
          ],
        },
        { roomId: room.id },
      ),
    ),
  );

  const received = await echoReply;
  const replyText = received.payload.message.text;

  humanWs.close();
  client.stop();

  if (!replyText.toLowerCase().includes('echo')) {
    throw new Error(`Expected Echo reply, got: ${replyText}`);
  }
  if (!replyText.includes(suffix)) {
    throw new Error(`Expected reply to echo source text containing ${suffix}, got: ${replyText}`);
  }

  console.log('SMOKE OK — Echo connected, joined room, and posted a public reply');
  console.log(`  room=${room.id}`);
  console.log(`  botId=${created.bot.id}`);
  console.log(`  humanText=${JSON.stringify(mentionText)}`);
  console.log(`  echoText=${JSON.stringify(replyText)}`);
  console.log(`  messageId=${received.payload.message.id}`);
}

await main();
