/**
 * Phase 6 smoke: bot token create/list/revoke, room send permission,
 * message idempotency ACK (clientMessageId echoed).
 *
 * Requires a running server:
 *   npm run dev:server
 *   npm run smoke:phase6 -w @chatao/server
 */
import {
  MessageTypes,
  type Envelope,
  type MessageNewPayload,
} from '@chatao/protocol';
import { randomUUID } from 'node:crypto';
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

function waitForType<T>(
  ws: WebSocket,
  type: string,
  timeoutMs = 8_000,
  pred?: (env: Envelope<string, T>) => boolean,
): Promise<Envelope<string, T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout waiting for ${type}`));
    }, timeoutMs);

    function onMessage(data: WebSocket.RawData) {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Envelope<string, T>;
        if (msg.type === type && (!pred || pred(msg))) {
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

async function main() {
  const suffix = randomUUID().slice(0, 8);
  const { body: reg } = await api<{ sessionToken: string }>('/api/auth/register', {
    method: 'POST',
    body: {
      username: `p6_${suffix}`,
      password: 'pass-phase6',
      displayName: 'Phase6',
    },
  });
  const session = reg.sessionToken;

  const { body: roomBody } = await api<{ room: { id: string } }>('/api/rooms', {
    method: 'POST',
    token: session,
    body: { name: `Phase6 ${suffix}` },
  });
  const roomId = roomBody.room.id;

  const { status: createStatus, body: botBody } = await api<{
    bot: { id: string };
    token: string;
    tokenMeta: { id: string; tokenPrefix: string };
  }>('/api/bots', {
    method: 'POST',
    token: session,
    body: {
      name: `Bot${suffix}`,
      description: 'Phase 6 smoke duty',
      capabilities: ['echo'],
      tokenLabel: 'primary',
    },
  });
  if (createStatus !== 201) throw new Error(`create bot failed: ${createStatus}`);
  const botId = botBody.bot.id;
  const tokenA = botBody.token;
  const tokenMetaA = botBody.tokenMeta;

  const { body: listed } = await api<{ tokens: Array<{ id: string; active: boolean }> }>(
    `/api/bots/${botId}/tokens`,
    { token: session },
  );
  if (!listed.tokens.some((t) => t.id === tokenMetaA.id && t.active)) {
    throw new Error('list tokens missing primary');
  }

  const { status: rotateStatus, body: rotated } = await api<{
    token: string;
    tokenMeta: { id: string };
  }>(`/api/bots/${botId}/tokens`, {
    method: 'POST',
    token: session,
    body: { label: 'rotate' },
  });
  if (rotateStatus !== 201) throw new Error('create token failed');
  const tokenB = rotated.token;

  const { status: revokeStatus } = await api(
    `/api/bots/${botId}/tokens/${tokenMetaA.id}/revoke`,
    { method: 'POST', token: session, body: {} },
  );
  if (revokeStatus !== 200) throw new Error('revoke failed');

  // Revoked token must not connect.
  {
    const ws = new WebSocket(`${WS_BASE}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.send(JSON.stringify(envelope(MessageTypes.BotConnect, { token: tokenA, protocolVersion: '1.0' })));
    const err = await waitForType<{ code: string }>(ws, MessageTypes.Error);
    if (err.payload.code !== 'unauthorized') {
      throw new Error(`expected unauthorized for revoked token, got ${err.payload.code}`);
    }
    ws.close();
  }

  // Active token connects, joins, sends with clientMessageId; ACK echoes it.
  {
    const ws = new WebSocket(`${WS_BASE}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    ws.send(
      JSON.stringify(
        envelope(MessageTypes.BotConnect, { token: tokenB, protocolVersion: '1.0' }),
      ),
    );
    await waitForType(ws, MessageTypes.BotConnected);
    ws.send(
      JSON.stringify(
        envelope(MessageTypes.RoomJoin, { roomId, historyLimit: 10 }, { roomId }),
      ),
    );
    await waitForType(ws, MessageTypes.RoomJoined);

    const clientMessageId = `idem_${suffix}`;
    ws.send(
      JSON.stringify(
        envelope(
          MessageTypes.MessageSend,
          { roomId, text: 'phase6 ack', clientMessageId },
          { roomId },
        ),
      ),
    );
    const neu = await waitForType<MessageNewPayload>(
      ws,
      MessageTypes.MessageNew,
      8_000,
      (e) => e.payload.message.clientMessageId === clientMessageId,
    );
    if (neu.payload.message.text !== 'phase6 ack') {
      throw new Error('unexpected message text');
    }

    // Idempotent retry → same durable id
    ws.send(
      JSON.stringify(
        envelope(
          MessageTypes.MessageSend,
          { roomId, text: 'phase6 ack DUPLICATE', clientMessageId },
          { roomId },
        ),
      ),
    );
    const replay = await waitForType<MessageNewPayload>(
      ws,
      MessageTypes.MessageNew,
      8_000,
      (e) => e.payload.message.clientMessageId === clientMessageId,
    );
    if (replay.payload.message.id !== neu.payload.message.id) {
      throw new Error('idempotent retry created a new message id');
    }
    ws.close();
  }

  // Permission: human not joined to a second room cannot send over HTTP.
  const { body: room2 } = await api<{ room: { id: string } }>('/api/rooms', {
    method: 'POST',
    token: session,
    body: { name: `Phase6 other ${suffix}` },
  });
  // Creator is auto-member of rooms they create — use a second user.
  const { body: other } = await api<{ sessionToken: string }>('/api/auth/register', {
    method: 'POST',
    body: {
      username: `p6o_${suffix}`,
      password: 'pass-phase6',
      displayName: 'Other',
    },
  });
  const denied = await api(`/api/rooms/${room2.room.id}/messages`, {
    method: 'POST',
    token: other.sessionToken,
    body: { text: 'nope', clientMessageId: randomUUID() },
  });
  if (denied.status !== 403) {
    throw new Error(`expected 403 for non-member send, got ${denied.status}`);
  }

  // Invite bot into room (durable membership) without requiring WS yet.
  await api(`/api/rooms/${roomId}/join`, { method: 'POST', token: session, body: {} });
  const invited = await api<{
    bot: { id: string };
    members: Array<{ id: string; kind: string }>;
  }>(`/api/rooms/${roomId}/bots`, {
    method: 'POST',
    token: session,
    body: { botId },
  });
  if (invited.status !== 201) {
    throw new Error(`invite bot failed: ${invited.status}`);
  }
  if (!invited.body.members.some((m) => m.id === botId && m.kind === 'bot')) {
    throw new Error('invited bot missing from room members');
  }
  const nonMemberInvite = await api(`/api/rooms/${room2.room.id}/bots`, {
    method: 'POST',
    token: other.sessionToken,
    body: { botId },
  });
  if (nonMemberInvite.status !== 403) {
    throw new Error(`expected 403 invite for non-member, got ${nonMemberInvite.status}`);
  }

  console.log('smoke-phase6 OK', {
    botId,
    roomId,
    revokedTokenPrefix: tokenMetaA.tokenPrefix,
    activeTokenId: rotated.tokenMeta.id,
    invitedBot: true,
  });
}

main().catch((err) => {
  console.error('smoke-phase6 FAILED', err);
  process.exit(1);
});
