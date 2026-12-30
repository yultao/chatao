/**
 * Presence sync smoke: A joins a room first; B joins later and must receive
 * presence.changed(online) for A (late-joiner snapshot), not only for self.
 *
 * Requires a running server (see smoke-realtime.ts).
 */
import {
  MessageTypes,
  type Envelope,
  type PresenceChangedPayload,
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

/** Collect presence.changed frames for a short window after join. */
function collectPresence(
  ws: WebSocket,
  windowMs: number,
): Promise<PresenceChangedPayload[]> {
  const seen: PresenceChangedPayload[] = [];
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      resolve(seen);
    }, windowMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, PresenceChangedPayload>;
        if (msg.type === MessageTypes.PresenceChanged) {
          seen.push(msg.payload);
        }
      } catch {
        // ignore
      }
    }

    ws.on('message', onMessage);
    // Ensure timer clears even if process ends early — callers close sockets.
    void timer;
  });
}

async function main() {
  const suffix = Date.now().toString(36);

  const early = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: { username: `early_${suffix}`, password: 'pass1234', displayName: 'Early' },
  });
  const late = await api<{ user: { id: string }; sessionToken: string }>('/api/auth/register', {
    body: { username: `late_${suffix}`, password: 'pass1234', displayName: 'Late' },
  });

  const { room } = await api<{ room: { id: string; name: string } }>('/api/rooms', {
    token: early.sessionToken,
    body: { name: `Presence Smoke ${suffix}` },
  });
  await api(`/api/rooms/${room.id}/join`, { token: late.sessionToken, body: {} });

  const wsEarly = await connectUserWs(early.sessionToken);
  const earlyJoined = waitForType<RoomJoinedPayload>(wsEarly, MessageTypes.RoomJoined);
  wsEarly.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 5 })),
  );
  await earlyJoined;

  const wsLate = await connectUserWs(late.sessionToken);
  const presenceWindow = collectPresence(wsLate, 800);
  const lateJoined = waitForType<RoomJoinedPayload>(wsLate, MessageTypes.RoomJoined);
  wsLate.send(
    JSON.stringify(envelope(MessageTypes.RoomJoin, { roomId: room.id, historyLimit: 5 })),
  );
  await lateJoined;
  const presence = await presenceWindow;

  wsEarly.close();
  wsLate.close();

  const onlineIds = new Set(
    presence.filter((p) => p.status === 'online').map((p) => p.actor.id),
  );

  if (!onlineIds.has(early.user.id)) {
    throw new Error(
      `Late joiner did not receive presence.online for early peer ${early.user.id}; got ${JSON.stringify(
        [...onlineIds],
      )}`,
    );
  }
  if (!onlineIds.has(late.user.id)) {
    throw new Error(
      `Late joiner did not receive own presence.online; got ${JSON.stringify([...onlineIds])}`,
    );
  }

  console.log('SMOKE OK — late joiner received presence sync for already-online peer');
  console.log(`  room=${room.id}`);
  console.log(`  early=${early.user.id}`);
  console.log(`  late=${late.user.id}`);
  console.log(`  onlineSnapshot=${JSON.stringify([...onlineIds])}`);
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
