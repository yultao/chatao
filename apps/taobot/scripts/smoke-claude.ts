/**
 * Phase 4 — Claude Code runtime smoke.
 *
 * If the Claude Code CLI is available (`claude` on PATH or CLAUDE_CODE_BIN):
 *   prove continuous work in one room + BotSession.runtimeSessionId resume
 *   after taobot restart.
 *
 * If not available: exit 0 with an honest SKIP (adapter still lands in tree).
 *
 * Usage (server must be running for the live path):
 *   npm run smoke:claude -w @chatao/taobot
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
import { attachRuntime } from '../src/runtime-host.js';
import {
  createClaudeCodeRuntime,
  isClaudeCliAvailable,
  resolveClaudeBin,
} from '../src/runtimes/claude-code.js';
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
  timeoutMs = 180_000,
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

async function main(): Promise<void> {
  const bin = resolveClaudeBin();
  if (!isClaudeCliAvailable(bin)) {
    console.log(
      `SMOKE SKIP — Claude Code CLI not available (bin=${bin}). Adapter scaffolded at apps/taobot/src/runtimes/claude-code.ts; set CLAUDE_CODE_BIN or install CLI to enable live proof.`,
    );
    process.exit(0);
  }

  await waitForHealth();
  const suffix = Date.now().toString(36);

  const human = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: {
      username: `claude_human_${suffix}`,
      password: 'pass1234',
      displayName: 'ClaudeHuman',
    },
  });
  const { room } = await api<{ room: { id: string } }>('/api/rooms', {
    token: human.sessionToken,
    body: { name: `Claude Smoke ${suffix}` },
  });
  await api(`/api/rooms/${room.id}/join`, { token: human.sessionToken, body: {} });

  const created = await api<{ bot: { id: string }; token: string }>('/api/bots', {
    token: human.sessionToken,
    body: {
      name: 'Claude',
      role: 'claude',
      description: 'Phase 4 Claude Code smoke',
      capabilities: ['claude'],
    },
  });

  process.env.CHATAO_BOT_TOKEN = created.token;
  process.env.CHATAO_ROOM_ID = room.id;
  process.env.CHATAO_BOT_NAME = 'Claude';
  process.env.CHATAO_BOT_ROLE = 'claude';

  const humanWs = await connectUserWs(human.sessionToken);
  humanWs.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 20 })),
  );
  await waitForType<RoomJoinedPayload>(humanWs, MessageTypes.RoomJoined, undefined, 10_000);

  function startClaude(): { client: TaobotClient; ready: Promise<void> } {
    const config = loadConfig();
    const client = new TaobotClient(config);
    attachRuntime(client, { runtime: createClaudeCodeRuntime() });
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Claude room.join timeout')), 15_000);
      client.on('roomJoined', (info) => {
        if (info.roomId === room.id) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    client.start();
    return { client, ready };
  }

  const pass1 = startClaude();
  await pass1.client.waitUntilConnected();
  await pass1.ready;

  const tag1 = `${suffix}-c1`;
  const reply1P = waitForType<MessageNewPayload>(
    humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.id === created.bot.id &&
      msg.payload.message.text.length > 0,
  );
  humanWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.id,
          text: `@Claude say hello once and include the token ${tag1}`,
          clientMessageId: randomUUID(),
          mentions: [{ id: created.bot.id, kind: 'bot', displayName: 'Claude' }],
        },
        { roomId: room.id },
      ),
    ),
  );
  const reply1 = await reply1P;
  console.log(`  pass1 reply=${JSON.stringify(reply1.payload.message.text).slice(0, 200)}`);

  const store = new BotSessionStore(BASE, created.token);
  await delay(500);
  const session1 = await store.get(room.id);
  if (!session1?.runtimeSessionId) {
    throw new Error(
      `Expected BotSession.runtimeSessionId after Claude turn, got ${JSON.stringify(session1)}`,
    );
  }
  const runtimeSessionId = session1.runtimeSessionId;

  pass1.client.stop();
  await delay(500);

  const pass2 = startClaude();
  await pass2.client.waitUntilConnected();
  await pass2.ready;
  await delay(400);

  const tag2 = `${suffix}-c2`;
  const reply2P = waitForType<MessageNewPayload>(
    humanWs,
    MessageTypes.MessageNew,
    (msg) =>
      msg.payload.message.sender.id === created.bot.id &&
      msg.payload.message.id !== reply1.payload.message.id,
  );
  humanWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        {
          roomId: room.id,
          text: `@Claude continue and include the token ${tag2}`,
          clientMessageId: randomUUID(),
          mentions: [{ id: created.bot.id, kind: 'bot', displayName: 'Claude' }],
        },
        { roomId: room.id },
      ),
    ),
  );
  const reply2 = await reply2P;
  await delay(500);
  const session2 = await store.get(room.id);

  humanWs.close();
  pass2.client.stop();

  if (session2?.runtimeSessionId !== runtimeSessionId) {
    throw new Error(
      `Expected runtimeSessionId to resume ${runtimeSessionId}, got ${session2?.runtimeSessionId}`,
    );
  }

  console.log('SMOKE OK — Claude Code continuous work + session resume');
  console.log(`  room=${room.id}`);
  console.log(`  botId=${created.bot.id}`);
  console.log(`  runtimeSessionId=${runtimeSessionId}`);
  console.log(`  pass2 reply=${JSON.stringify(reply2.payload.message.text).slice(0, 200)}`);
}

await main();
