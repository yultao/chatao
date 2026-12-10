/**
 * One-off smoke: room.joined carries autoActPolicy/autoActContinuity;
 * bot.register persists autoAct onto members.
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
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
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

const { sessionToken } = await api('/api/auth/register', {
  method: 'POST',
  body: { username: `u_${suffix}`, password: 'pass1234', displayName: 'U' },
});
const { room } = await api('/api/rooms', {
  method: 'POST',
  token: sessionToken,
  body: { name: `Policy ${suffix}` },
});
await api(`/api/rooms/${room.id}`, {
  method: 'PATCH',
  token: sessionToken,
  body: { autoActPolicy: 'open', autoActContinuity: false },
});
const { bot, token: botToken } = await api('/api/bots', {
  method: 'POST',
  token: sessionToken,
  body: { name: `Bot ${suffix}` },
});
await api(`/api/rooms/${room.id}/bots`, {
  method: 'POST',
  token: sessionToken,
  body: { botId: bot.id },
});

const memberships = await api('/api/bots/me/rooms', { token: botToken });
const mem = memberships.rooms.find((r) => r.id === room.id);
if (!mem || mem.autoActPolicy !== 'open' || mem.autoActContinuity !== false) {
  throw new Error(`memberships missing policy: ${JSON.stringify(mem)}`);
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
      autoAct: 'always',
    }),
  ),
);
const registered = await waitFor(ws, 'bot.registered');
if (registered.payload?.bot?.autoAct !== 'always') {
  throw new Error(`register missing autoAct: ${JSON.stringify(registered.payload)}`);
}

ws.send(
  JSON.stringify(
    envelope('room.join', { roomId: room.id, historyLimit: 5 }, { roomId: room.id }),
  ),
);
const joined = await waitFor(ws, 'room.joined');
const p = joined.payload;
if (p.autoActPolicy !== 'open' || p.autoActContinuity !== false) {
  throw new Error(`room.joined missing policy: ${JSON.stringify(p)}`);
}
const member = (p.members || []).find((m) => m.id === bot.id);
if (member?.autoAct !== 'always') {
  throw new Error(`member autoAct missing: ${JSON.stringify(member)}`);
}

ws.close();
console.log('SMOKE OK — room.joined policy + member autoAct', {
  autoActPolicy: p.autoActPolicy,
  autoActContinuity: p.autoActContinuity,
  memberAutoAct: member.autoAct,
});
