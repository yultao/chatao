/**
 * Smoke: in-flight Runtime Events rehydrate via room.joined.activeEvents.
 *
 * Usage (server already on :8787):
 *   npx tsx apps/server/scripts/smoke-active-events.ts
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import {
  MessageTypes,
  type Envelope,
  type EventNewPayload,
  type RoomJoinedPayload,
} from '@chatao/protocol';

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

function envelope<T>(type: string, payload: T, opts?: { roomId?: string; correlationId?: string }) {
  return {
    id: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    payload,
    ...(opts?.roomId ? { roomId: opts.roomId } : {}),
    ...(opts?.correlationId ? { correlationId: opts.correlationId } : {}),
  };
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

function waitForType<T>(
  ws: WebSocket,
  type: string,
  pred?: (m: Envelope<string, T>) => boolean,
  timeoutMs = 10_000,
): Promise<Envelope<string, T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeoutMs);
    const onMsg = (data: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, T>;
        if (msg.type !== type) return;
        if (pred && !pred(msg)) return;
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      } catch {
        // ignore
      }
    };
    ws.on('message', onMsg);
  });
}

async function connectBotWs(token: string): Promise<WebSocket> {
  const ws = new WebSocket(`${WS_BASE}/ws`);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  ws.send(JSON.stringify(envelope(MessageTypes.BotConnect, { token })));
  await waitForType(ws, MessageTypes.BotConnected);
  return ws;
}

async function connectUserWs(sessionToken: string): Promise<WebSocket> {
  const ws = new WebSocket(
    `${WS_BASE}/ws?token=${encodeURIExtension(sessionToken)}`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return ws;
}

function encodeURIExtension(s: string): string {
  return encodeURIComponent(s);
}

async function main() {
  const tag = randomUUID().slice(0, 8);
  const user = await http<{ sessionToken: string; user: { id: string } }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: `ae_${tag}`,
      password: 'smoke-active-events-pass',
      displayName: `AE ${tag}`,
    }),
  });

  const room = await http<{ room: { id: string } }>('/api/rooms', {
    method: 'POST',
    headers: { authorization: `Bearer ${user.sessionToken}` },
    body: JSON.stringify({ name: `AE Room ${tag}`, visibility: 'public' }),
  });

  const created = await http<{ bot: { id: string; displayName?: string }; token: string }>(
    '/api/bots',
    {
      method: 'POST',
      headers: { authorization: `Bearer ${user.sessionToken}` },
      body: JSON.stringify({
        name: `AEBot_${tag}`,
          description: 'Active events smoke duty',
        capabilities: ['echo'],
      }),
    },
  );

  await http(`/api/rooms/${room.room.id}/bots`, {
    method: 'POST',
    headers: { authorization: `Bearer ${user.sessionToken}` },
    body: JSON.stringify({ botId: created.bot.id }),
  });

  const botWs = await connectBotWs(created.token);
  botWs.send(
    JSON.stringify(
      envelope(MessageTypes.RoomJoin, { roomId: room.room.id, historyLimit: 5 }, {
        roomId: room.room.id,
      }),
    ),
  );
  await waitForType(botWs, MessageTypes.RoomJoined);

  const taskId = `task_${tag}`;
  botWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.EventPublish,
        {
          roomId: room.room.id,
          kind: 'thinking',
          summary: 'Reasoning…',
          taskId,
          data: {
            stream: true,
            stream_channel: 'thinking',
            thinking: 'step one then step two',
            text: 'step one then step two',
          },
        },
        { roomId: room.room.id, correlationId: taskId },
      ),
    ),
  );

  // Give hub a tick to store active event.
  await new Promise((r) => setTimeout(r, 50));

  const userWs = await connectUserWs(user.sessionToken);
  const joinedWait = waitForType<RoomJoinedPayload>(
    userWs,
    MessageTypes.RoomJoined,
    (m) => m.payload.roomId === room.room.id,
  );
  userWs.send(
    JSON.stringify(
      envelope(MessageTypes.RoomJoin, { roomId: room.room.id, historyLimit: 5 }, {
        roomId: room.room.id,
      }),
    ),
  );
  const joined = await joinedWait;
  const active = joined.payload.activeEvents ?? [];
  const thinking = active.find(
    (e: EventNewPayload) => e.kind === 'thinking' && e.actor.id === created.bot.id,
  );
  if (!thinking) {
    throw new Error(
      `Expected thinking in room.joined.activeEvents, got ${JSON.stringify(active)}`,
    );
  }
  if (thinking.data?.thinking !== 'step one then step two') {
    throw new Error(`Unexpected thinking payload: ${JSON.stringify(thinking.data)}`);
  }

  // Complete → activeEvents should clear on next join.
  botWs.send(
    JSON.stringify(
      envelope(
        MessageTypes.EventPublish,
        { roomId: room.room.id, kind: 'completed', summary: 'done', taskId },
        { roomId: room.room.id, correlationId: taskId },
      ),
    ),
  );
  await new Promise((r) => setTimeout(r, 50));

  const userWs2 = await connectUserWs(user.sessionToken);
  const joined2Wait = waitForType<RoomJoinedPayload>(
    userWs2,
    MessageTypes.RoomJoined,
    (m) => m.payload.roomId === room.room.id,
  );
  userWs2.send(
    JSON.stringify(
      envelope(MessageTypes.RoomJoin, { roomId: room.room.id, historyLimit: 5 }, {
        roomId: room.room.id,
      }),
    ),
  );
  const joined2 = await joined2Wait;
  const leftover = (joined2.payload.activeEvents ?? []).filter(
    (e) => e.actor.id === created.bot.id && e.kind === 'thinking',
  );
  if (leftover.length) {
    throw new Error('thinking should clear after completed');
  }

  console.log(JSON.stringify({ ok: true, rehydratedThinking: true, clearedAfterComplete: true }, null, 2));
  botWs.close();
  userWs.close();
  userWs2.close();
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
