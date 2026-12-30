/**
 * Smoke: room.joined and bot memberships carry the room reply override.
 * Reply policy is the bots row. bot.register must not overwrite it.
 * A room `mention` override is announced even when the bot itself is `always`.
 */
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
if (room.autoActPolicy !== 'decide') {
  throw new Error(`new room expected decide, got ${room.autoActPolicy}`);
}

const rejected = await api(`/api/rooms/${room.id}`, {
  method: 'PATCH',
  token: sessionToken,
  body: { autoActPolicy: 'open', autoActContinuity: false },
});
if (rejected.status !== 400) {
  throw new Error(`legacy policy patch should be 400, got ${rejected.status}`);
}

const patched = await api(`/api/rooms/${room.id}`, {
  method: 'PATCH',
  token: sessionToken,
  body: { autoActPolicy: 'mention' },
});
if (patched.status !== 200 || patched.data.room?.autoActPolicy !== 'mention') {
  throw new Error(`policy patch failed ${patched.status} ${JSON.stringify(patched.data)}`);
}

const made = await api('/api/bots', {
  method: 'POST',
  token: sessionToken,
  body: {
    name: `Bot ${suffix}`,
    role: 'smoke',
    description: 'Policy smoke duty',
    capabilities: ['echo'],
    autoAct: 'always',
  },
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
if (!mem || mem.autoActPolicy !== 'mention') {
  throw new Error(`memberships must carry room mention override: ${JSON.stringify(mem)}`);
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
      role: 'clobber',
      description: 'should not overwrite duty',
      capabilities: ['nope'],
      autoAct: 'mention',
    }),
  ),
);
const registeredBot = await waitFor(ws, 'bot.registered');
if (registeredBot.payload?.bot?.autoAct !== 'always') {
  throw new Error(`register clobbered autoAct: ${JSON.stringify(registeredBot.payload)}`);
}
if (registeredBot.payload?.bot?.role !== 'smoke') {
  throw new Error(`register clobbered role: ${JSON.stringify(registeredBot.payload)}`);
}
if (registeredBot.payload?.bot?.description !== 'Policy smoke duty') {
  throw new Error(`register clobbered duty: ${JSON.stringify(registeredBot.payload)}`);
}

ws.send(
  JSON.stringify(
    envelope('room.join', { roomId: room.id, historyLimit: 5 }, { roomId: room.id }),
  ),
);
const joined = await waitFor(ws, 'room.joined');
const p = joined.payload;
if (p.autoActPolicy !== 'mention') {
  throw new Error(`room.joined missing mention override: ${JSON.stringify(p)}`);
}
if ('autoActContinuity' in p) {
  throw new Error(`room.joined must not carry continuity flag: ${JSON.stringify(p)}`);
}
const member = (p.members || []).find((m) => m.id === bot.id);
if (member?.autoAct !== 'always') {
  throw new Error(`member autoAct missing: ${JSON.stringify(member)}`);
}

const messageWait = waitFor(ws, 'message.new');
const posted = await api(`/api/rooms/${room.id}/messages`, {
  method: 'POST',
  token: sessionToken,
  body: { text: 'hello from human' },
});
if (posted.status !== 201 && posted.status !== 200) {
  throw new Error(`post message ${posted.status} ${JSON.stringify(posted.data)}`);
}
const messageNew = await messageWait;
if (messageNew.payload?.roomAutoActPolicy !== 'mention') {
  throw new Error(`message.new missing room override: ${JSON.stringify(messageNew.payload)}`);
}

ws.close();
console.log('SMOKE OK — room mention override on join, memberships, and message.new', {
  roomPolicy: p.autoActPolicy,
  memberAutoAct: member.autoAct,
  messagePolicy: messageNew.payload.roomAutoActPolicy,
});
