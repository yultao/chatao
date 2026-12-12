/**
 * Smoke: room.joined does not carry a room reply policy.
 * bot.register still persists autoAct onto members.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';

const BASE = process.env.CHATAO_URL ?? 'http://127.0.0.1:8787';
const suffix = randomUUID().slice(0, 8);

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function envelope(type, payload, extra = {}) {
  return {
    id: randomUUID(),
    type,
    timestamp: new Date().toISOString(),
    payload,
    ...extra,
  };
}

function waitFor(ws, type, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`Timeout waiting for ${type}`));
    }, timeoutMs);
    function onMessage(raw) {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === type) {
          clearTimeout(timer);
          ws.off('message', onMessage);
          resolve(msg);
        }
      } catch {
        /* ignore */
      }
    }
    ws.on('message', onMessage);
  });
}

const registered = await api('/api/auth/register', {
  method: 'POST',
  body: { username: `u_${suffix}`, password: 'pass1234', displayName: 'U' },
});
if (registered.status !== 201 && registered.status !== 200) {
  throw new Error(`register user ${registered.status} ${JSON.stringify(registered.data)}`);
}
const sessionToken = registered.data.sessionToken;

const created = await api('/api/rooms', {
  method: 'POST',
  token: sessionToken,
  body: { name: `Policy ${suffix}` },
});
if (created.status !== 201) {
  throw new Error(`create room ${created.status} ${JSON.stringify(created.data)}`);
}
const room = created.data.room;

const rejected = await api(`/api/rooms/${room.id}`, {
  method: 'PATCH',
  token: sessionToken,
  body: { autoActPolicy: 'open', autoActContinuity: false },
});
if (rejected.status !== 400) {
  throw new Error(`policy patch should be 400, got ${rejected.status}`);
}

const made = await api('/api/bots', {
  method: 'POST',
  token: sessionToken,
  body: { name: `Bot ${suffix}` },
});
if (made.status !== 201 && made.status !== 200) {
  throw new Error(`create bot ${made.status} ${JSON.stringify(made.data)}`);
}
const { bot, token: botToken } = made.data;

const invited = await api(`/api/rooms/${room.id}/bots`, {
  method: 'POST',
  token: sessionToken,
  body: { botId: bot.id },
});
if (invited.status >= 400) {
  throw new Error(`invite ${invited.status} ${JSON.stringify(invited.data)}`);
}

const memberships = await api('/api/bots/me/rooms', { token: botToken });
const mem = memberships.data.rooms.find((r) => r.id === room.id);
if (!mem || 'autoActPolicy' in mem || 'autoActContinuity' in mem) {
  throw new Error(`memberships must not carry room policy: ${JSON.stringify(mem)}`);
}

const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws');
await new Promise((resolve, reject) => {
  ws.once('open', resolve);
  ws.once('error', reject);
});

ws.send(JSON.stringify(envelope('bot.connect', { token: botToken, protocolVersion: '1.0' })));
await waitFor(ws, 'bot.connected');

ws.send(
  JSON.stringify(
    envelope('bot.register', {
      name: `Bot ${suffix}`,
      autoAct: 'decide',
    }),
  ),
);
const registeredBot = await waitFor(ws, 'bot.registered');
if (registeredBot.payload?.bot?.autoAct !== 'decide') {
  throw new Error(`register missing autoAct: ${JSON.stringify(registeredBot.payload)}`);
}

ws.send(
  JSON.stringify(
    envelope('room.join', { roomId: room.id, historyLimit: 5 }, { roomId: room.id }),
  ),
);
const joined = await waitFor(ws, 'room.joined');
const p = joined.payload;
if ('autoActPolicy' in p || 'autoActContinuity' in p) {
  throw new Error(`room.joined must not carry policy: ${JSON.stringify(p)}`);
}
const member = (p.members || []).find((m) => m.id === bot.id);
if (member?.autoAct !== 'decide') {
  throw new Error(`member autoAct missing: ${JSON.stringify(member)}`);
}

ws.close();
console.log('SMOKE OK — room.joined has no reply policy; member autoAct=decide', {
  memberAutoAct: member.autoAct,
});
