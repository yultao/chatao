/**
 * Phase 3 collaboration smoke (Architecture Review scene):
 *   Human @Relay → Relay @Echo → Echo replies (@Relay) → Relay continues
 *
 * Entire chain is public `message.new` visible on the human WS.
 *
 * Usage (server must be running):
 *   npm run smoke:collab
 */
import {
  MessageTypes,
  type Envelope,
  type MessageNewPayload,
  type RoomJoinedPayload,
  type RoomMessage,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { loadConfig } from '../src/config.js';
import { TaobotClient } from '../src/client.js';
import { attachEchoBot } from '../src/echo.js';
import { attachRelayBot } from '../src/relay.js';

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

function envelope(type: string, payload: unknown, extra?: { roomId?: string; correlationId?: string }): Envelope {
  return {
    id: randomUUID(),
    type: type as Envelope['type'],
    timestamp: new Date().toISOString(),
    payload,
    ...(extra?.roomId ? { roomId: extra.roomId } : {}),
    ...(extra?.correlationId ? { correlationId: extra.correlationId } : {}),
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

function collectMessageNews(
  ws: WebSocket,
  predicate: (msg: RoomMessage) => boolean,
  count: number,
  timeoutMs = 20_000,
): Promise<RoomMessage[]> {
  return new Promise((resolve, reject) => {
    const found: RoomMessage[] = [];
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `Timeout waiting for ${count} matching message.new (got ${found.length}): ${found.map((m) => m.text).join(' | ')}`,
        ),
      );
    }, timeoutMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, MessageNewPayload>;
        if (msg.type !== MessageTypes.MessageNew) {
          if (msg.type === MessageTypes.Error) {
            cleanup();
            reject(new Error(`Server error: ${JSON.stringify(msg.payload)}`));
          }
          return;
        }
        const roomMessage = msg.payload.message;
        if (predicate(roomMessage)) {
          found.push(roomMessage);
          if (found.length >= count) {
            cleanup();
            resolve(found);
          }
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

function startBot(opts: {
  token: string;
  roomId: string;
  name: string;
  role: 'echo' | 'relay';
  peerBotId?: string;
}): { client: TaobotClient; joined: Promise<void> } {
  process.env.CHATAO_BOT_TOKEN = opts.token;
  process.env.CHATAO_ROOM_ID = opts.roomId;
  process.env.CHATAO_BOT_NAME = opts.name;
  process.env.CHATAO_BOT_ROLE = opts.role;
  process.env.ECHO_TEXT_MENTION = '0';
  if (opts.peerBotId) {
    process.env.CHATAO_PEER_BOT_ID = opts.peerBotId;
  } else {
    delete process.env.CHATAO_PEER_BOT_ID;
  }
  process.env.CHATAO_PEER_BOT_NAME = 'Echo';

  const config = loadConfig();
  const client = new TaobotClient(config);
  if (opts.role === 'relay') {
    attachRelayBot(client, {
      ...(opts.peerBotId ? { echoBotId: opts.peerBotId } : {}),
      echoBotName: 'Echo',
    });
  } else {
    attachEchoBot(client);
  }

  const joined = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${opts.name} room.join timeout`)), 15_000);
    client.on('roomJoined', (info) => {
      if (info.roomId === opts.roomId) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  client.start();
  return { client, joined };
}

async function main(): Promise<void> {
  await waitForHealth();
  const suffix = Date.now().toString(36);

  const human = await api<{ user: { id: string; displayName: string }; sessionToken: string }>(
    '/api/auth/register',
    {
      body: {
        username: `collab_human_${suffix}`,
        password: 'pass1234',
        displayName: 'CollabHuman',
      },
    },
  );

  const { room } = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    token: human.sessionToken,
    body: { name: `Architecture Review ${suffix}` },
  });
  await api(`/api/rooms/${room.id}/join`, { token: human.sessionToken, body: {} });

  const echoCreated = await api<{ bot: { id: string }; token: string }>('/api/bots', {
    token: human.sessionToken,
    body: {
      name: 'Echo',
      role: 'echo',
      description: 'Phase 3 collab Echo',
      capabilities: ['echo'],
    },
  });

  const relayCreated = await api<{ bot: { id: string }; token: string }>('/api/bots', {
    token: human.sessionToken,
    body: {
      name: 'Relay',
      role: 'relay',
      description: 'Phase 3 Claude-stub Relay',
      capabilities: ['relay'],
    },
  });

  const echo = startBot({
    token: echoCreated.token,
    roomId: room.id,
    name: 'Echo',
    role: 'echo',
  });
  await echo.client.waitUntilConnected();
  await echo.joined;

  const relay = startBot({
    token: relayCreated.token,
    roomId: room.id,
    name: 'Relay',
    role: 'relay',
    peerBotId: echoCreated.bot.id,
  });
  await relay.client.waitUntilConnected();
  await relay.joined;

  const humanWs = await connectUserWs(human.sessionToken);
  const humanJoined = waitForType<RoomJoinedPayload>(humanWs, MessageTypes.RoomJoined);
  humanWs.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 20 })),
  );
  await humanJoined;

  // Expect three bot hops after the human message (filtered below):
  // 1) Relay @Echo, 2) Echo validates + @Relay, 3) Relay continues
  const chainPromise = collectMessageNews(
    humanWs,
    (m) => {
      if (m.sender.id === echoCreated.bot.id) {
        return m.text.includes(suffix) || /valid/i.test(m.text);
      }
      if (m.sender.id === relayCreated.bot.id) {
        return m.text.includes(suffix) || /continuing/i.test(m.text);
      }
      return false;
    },
    3,
  );

  const mentionText = `Hey @Relay, kick off Architecture Review ${suffix} — ask Echo to validate the envelope.`;
  const correlationId = randomUUID();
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
              id: relayCreated.bot.id,
              kind: 'bot',
              displayName: 'Relay',
              range: { start: 4, end: 10 },
            },
          ],
        },
        { roomId: room.id, correlationId },
      ),
    ),
  );

  const chain = await chainPromise;
  humanWs.close();
  echo.client.stop();
  relay.client.stop();

  const [relayAsk, echoReply, relayContinue] = chain;

  if (relayAsk.sender.id !== relayCreated.bot.id) {
    throw new Error(`Step1 expected Relay, got ${relayAsk.sender.displayName}: ${relayAsk.text}`);
  }
  if (!relayAsk.mentions?.some((m) => m.id === echoCreated.bot.id && m.kind === 'bot')) {
    throw new Error(`Step1 Relay must structured-mention Echo: ${JSON.stringify(relayAsk.mentions)}`);
  }

  if (echoReply.sender.id !== echoCreated.bot.id) {
    throw new Error(`Step2 expected Echo, got ${echoReply.sender.displayName}: ${echoReply.text}`);
  }
  if (!echoReply.mentions?.some((m) => m.id === relayCreated.bot.id && m.kind === 'bot')) {
    throw new Error(`Step2 Echo must structured-mention Relay: ${JSON.stringify(echoReply.mentions)}`);
  }
  if (!/valid/i.test(echoReply.text)) {
    throw new Error(`Step2 Echo should acknowledge validation: ${echoReply.text}`);
  }

  if (relayContinue.sender.id !== relayCreated.bot.id) {
    throw new Error(
      `Step3 expected Relay continue, got ${relayContinue.sender.displayName}: ${relayContinue.text}`,
    );
  }
  if (!/continuing/i.test(relayContinue.text)) {
    throw new Error(`Step3 Relay should continue: ${relayContinue.text}`);
  }

  // Anti-noise: Echo must not auto-act on Relay's continue (no bot mention of Echo).
  const echoMentionsOnContinue = relayContinue.mentions?.filter(
    (m) => m.kind === 'bot' && m.id === echoCreated.bot.id,
  );
  if (echoMentionsOnContinue?.length) {
    throw new Error('Step3 Relay continue must not @Echo (would loop)');
  }

  console.log('SMOKE OK — Human → Relay → Echo → Relay public collaboration chain');
  console.log(`  room=${room.id}`);
  console.log(`  relayId=${relayCreated.bot.id}`);
  console.log(`  echoId=${echoCreated.bot.id}`);
  console.log(`  humanText=${JSON.stringify(mentionText)}`);
  console.log(`  1.relayAsk=${JSON.stringify(relayAsk.text)}`);
  console.log(`  2.echoReply=${JSON.stringify(echoReply.text)}`);
  console.log(`  3.relayContinue=${JSON.stringify(relayContinue.text)}`);
  console.log(
    `  correlationIds=${[relayAsk, echoReply, relayContinue].map((m) => m.correlationId).join(',')}`,
  );
}

await main();
