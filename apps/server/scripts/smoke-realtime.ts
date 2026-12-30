/**
 * Completion criterion smoke test:
 * Two human WebSocket clients join the same room; A sends, B receives message.new in realtime.
 *
 * Usage (server must be running, or this script starts one if CHATAO_SMOKE_EMBED=1):
 *   npm run smoke -w @chatao/server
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

const BASE = (() => {
  const url = process.env.CHATAO_URL?.trim().replace(/\/$/, '');
  if (!url) {
    throw new Error(
      'CHATAO_URL is required, e.g. CHATAO_URL=http://127.0.0.1:8787. There is no default.',
    );
  }
  return url;
})();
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
  timeoutMs = 5_000,
): Promise<Envelope<string, T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${type}`));
    }, timeoutMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, T>;
        if (msg.type === type) {
          cleanup();
          resolve(msg);
        }
        if (msg.type === MessageTypes.Error) {
          cleanup();
          reject(new Error(`Server error while waiting for ${type}: ${JSON.stringify(msg.payload)}`));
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

async function main() {
  const suffix = Date.now().toString(36);

  const alice = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: { username: `alice_${suffix}`, password: 'pass1234', displayName: 'Alice' },
  });
  const bob = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: { username: `bob_${suffix}`, password: 'pass1234', displayName: 'Bob' },
  });

  const { room } = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    token: alice.sessionToken,
    body: { name: `Smoke Room ${suffix}` },
  });

  await api(`/api/rooms/${room.id}/join`, { token: bob.sessionToken, body: {} });

  const wsAlice = await connectUserWs(alice.sessionToken);
  const wsBob = await connectUserWs(bob.sessionToken);

  const bobJoined = waitForType<RoomJoinedPayload>(wsBob, MessageTypes.RoomJoined);
  wsBob.send(JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 10 })));
  await bobJoined;

  const aliceJoined = waitForType<RoomJoinedPayload>(wsAlice, MessageTypes.RoomJoined);
  wsAlice.send(JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 10 })));
  await aliceJoined;

  const text = `hello from alice ${suffix}`;
  const bobSees = waitForType<MessageNewPayload>(wsBob, MessageTypes.MessageNew);

  wsAlice.send(
    JSON.stringify(
      envelope(
        MessageTypes.MessageSend,
        { roomId: room.id, text, clientMessageId: randomUUID() },
        { roomId: room.id },
      ),
    ),
  );

  const received = await bobSees;
  const gotText = received.payload.message.text;

  wsAlice.close();
  wsBob.close();

  if (gotText !== text) {
    throw new Error(`Expected Bob to receive "${text}", got "${gotText}"`);
  }

  // Also verify history via HTTP
  const history = await api<{ messages: Array<{ text: string }> }>(
    `/api/rooms/${room.id}/messages`,
    { token: bob.sessionToken },
  );
  if (!history.messages.some((m) => m.text === text)) {
    throw new Error('Message missing from HTTP history');
  }

  console.log('SMOKE OK — Bob received Alice message in realtime');
  console.log(`  room=${room.id}`);
  console.log(`  text=${JSON.stringify(text)}`);
  console.log(`  messageId=${received.payload.message.id}`);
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

await waitForHealth();
await main();
