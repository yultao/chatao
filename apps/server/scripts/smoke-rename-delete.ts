/**
 * Smoke: room/bot rename + delete (owner-only), cascade memberships/messages/tokens.
 *
 * Requires a running server:
 *   npm run dev:server
 *   npm run smoke:rename-delete -w @chatao/server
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
  const body = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, body };
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

/** Connect as the bot and bot.register with a bogus name; return registered payload. */
async function botRegister(botToken: string): Promise<{
  bot: { id: string; displayName?: string };
  description?: string;
  runtime?: { implementation?: string; model?: string };
}> {
  const wsBase = BASE.replace(/^http/, 'ws');
  const ws = new WebSocket(`${wsBase}/ws`);
  const waitFor = (type: string) =>
    new Promise<{ payload: never }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting ${type}`)), 5000);
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as { type: string; payload: never };
        if (msg.type === type) {
          clearTimeout(timer);
          resolve(msg);
        } else if (msg.type === 'error') {
          clearTimeout(timer);
          reject(new Error(`ws error: ${JSON.stringify(msg.payload)}`));
        }
      });
    });
  try {
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const connected = waitFor('bot.connected');
    ws.send(
      JSON.stringify({
        id: randomUUID(),
        type: 'bot.connect',
        timestamp: new Date().toISOString(),
        payload: { token: botToken },
      }),
    );
    await connected;
    const registered = waitFor('bot.registered');
    ws.send(
      JSON.stringify({
        id: randomUUID(),
        type: 'bot.register',
        timestamp: new Date().toISOString(),
        // Bogus profile from the process: server must ignore it.
        payload: {
          name: 'ProcessOwnedName',
          avatarUrl: 'https://example.invalid/x.png',
          runtime: { implementation: 'smoke', model: 'smoke-model' },
        },
      }),
    );
    return (await registered).payload;
  } finally {
    ws.close();
  }
}

async function main() {
  const suffix = randomUUID().slice(0, 8);

  const { body: ownerReg } = await api<{ sessionToken: string; user: { id: string } }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        username: `owner_${suffix}`,
        password: 'pass1234',
        displayName: 'Owner',
      },
    },
  );
  const ownerToken = ownerReg.sessionToken;
  assert(ownerToken, 'owner session missing');

  const { body: otherReg } = await api<{ sessionToken: string }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: {
        username: `other_${suffix}`,
        password: 'pass1234',
        displayName: 'Other',
      },
    },
  );
  const otherToken = otherReg.sessionToken;
  assert(otherToken, 'other session missing');

  // --- Room rename / delete -------------------------------------------------
  const { status: createRoomStatus, body: createdRoom } = await api<{
    room: { id: string; name: string; created_by: string };
  }>('/api/rooms', {
    method: 'POST',
    token: ownerToken,
    body: { name: `Room ${suffix}` },
  });
  assert(createRoomStatus === 201, `create room failed: ${createRoomStatus}`);
  const roomId = createdRoom.room.id;

  await api(`/api/rooms/${roomId}/join`, { method: 'POST', token: otherToken, body: {} });
  await api(`/api/rooms/${roomId}/messages`, {
    method: 'POST',
    token: ownerToken,
    body: { text: 'hello before delete' },
  });

  const { status: otherRenameStatus } = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: otherToken,
    body: { name: 'Hijack' },
  });
  assert(otherRenameStatus === 403, `non-owner room rename expected 403, got ${otherRenameStatus}`);

  const { status: renameRoomStatus, body: renamedRoom } = await api<{
    room: {
      id: string;
      name: string;
      visibility: string;
      autoActPolicy: string;
    };
  }>(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { name: `Renamed ${suffix}` },
  });
  assert(renameRoomStatus === 200, `room rename failed: ${renameRoomStatus}`);
  assert(renamedRoom.room.name === `Renamed ${suffix}`, 'room name not updated');
  assert(renamedRoom.room.autoActPolicy === 'decide', 'new room policy defaults to decide');
  assert(
    !('autoActContinuity' in renamedRoom.room),
    'continuity is a hard rule, not a room field',
  );

  const { status: legacyStatus } = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: {
      autoActPolicy: 'mention_only',
      autoActContinuity: false,
    },
  });
  assert(legacyStatus === 400, `legacy room policy names expected 400, got ${legacyStatus}`);

  const { status: policyStatus, body: policyRoom } = await api<{
    room: { autoActPolicy: string };
  }>(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { autoActPolicy: 'mention' },
  });
  assert(policyStatus === 200, `room policy update failed: ${policyStatus}`);
  assert(policyRoom.room.autoActPolicy === 'mention', 'room mention override not saved');

  const { status: getStatus, body: gotRoom } = await api<{
    room: { name: string; visibility: string; autoActPolicy: string };
  }>(`/api/rooms/${roomId}`, { token: ownerToken });
  assert(getStatus === 200, `get room failed: ${getStatus}`);
  assert(gotRoom.room.name === `Renamed ${suffix}`, 'GET room name not persisted');
  assert(gotRoom.room.autoActPolicy === 'mention', 'GET room policy not persisted');

  const { status: otherVisStatus } = await api(`/api/rooms/${roomId}`, {
    method: 'PATCH',
    token: otherToken,
    body: { visibility: 'private' },
  });
  assert(
    otherVisStatus === 403,
    `non-owner room update expected 403, got ${otherVisStatus}`,
  );

  const { status: putRenameStatus, body: putRoom } = await api<{
    room: { name: string; visibility: string; autoActPolicy: string };
  }>(`/api/rooms/${roomId}`, {
    method: 'PUT',
    token: ownerToken,
    body: { name: `Put ${suffix}`, visibility: 'private' },
  });
  assert(putRenameStatus === 200, `room PUT rename failed: ${putRenameStatus}`);
  assert(putRoom.room.name === `Put ${suffix}`, 'room PUT name not updated');
  assert(putRoom.room.visibility === 'private', 'room PUT visibility not updated');
  assert(putRoom.room.autoActPolicy === 'mention', 'room PUT must keep the reply override');

  // --- Bot rename / delete --------------------------------------------------
  const { status: createBotStatus, body: createdBot } = await api<{
    bot: { id: string; displayName?: string };
    token: string;
    tokenMeta: { id: string };
  }>('/api/bots', {
    method: 'POST',
    token: ownerToken,
    body: {
      name: `Bot ${suffix}`,
      description: 'Rename smoke duty',
      capabilities: ['echo'],
      tokenLabel: 'primary',
    },
  });
  assert(createBotStatus === 201, `create bot failed: ${createBotStatus}`);
  const botId = createdBot.bot.id;
  const botToken = createdBot.token;

  await api(`/api/rooms/${roomId}/bots`, {
    method: 'POST',
    token: ownerToken,
    body: { botId },
  });

  const { status: otherBotRenameStatus } = await api(`/api/bots/${botId}`, {
    method: 'PATCH',
    token: otherToken,
    body: { name: 'Stolen' },
  });
  assert(
    otherBotRenameStatus === 403,
    `non-owner bot rename expected 403, got ${otherBotRenameStatus}`,
  );

  const { status: renameBotStatus, body: renamedBot } = await api<{
    bot: { id: string; displayName?: string };
  }>(`/api/bots/${botId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { displayName: `RenamedBot ${suffix}` },
  });
  assert(renameBotStatus === 200, `bot rename failed: ${renameBotStatus}`);
  assert(
    renamedBot.bot.displayName === `RenamedBot ${suffix}`,
    'bot displayName not updated',
  );

  const { body: roomDetail } = await api<{
    members: Array<{ id: string; displayName?: string }>;
  }>(`/api/rooms/${roomId}`, { token: ownerToken });
  const botMember = roomDetail.members.find((m) => m.id === botId);
  assert(botMember, 'bot membership missing after rename');
  assert(
    botMember.displayName === `RenamedBot ${suffix}`,
    'room membership display name not synced',
  );

  // Re-register as the bot process with a bogus name: the client rename
  // and stored duty must survive; only runtime identity updates.
  const registered = await botRegister(botToken);
  assert(
    registered.bot.displayName === `RenamedBot ${suffix}`,
    `register overwrote bot name: ${registered.bot.displayName}`,
  );
  assert(
    registered.description === 'Rename smoke duty',
    'register overwrote bot duty',
  );
  assert(registered.runtime?.model === 'smoke-model', 'runtime not recorded');

  const { status: deleteBotStatus } = await api(`/api/bots/${botId}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert(deleteBotStatus === 200, `bot delete failed: ${deleteBotStatus}`);

  const { status: botGoneStatus } = await api(`/api/bots/${botId}`, { token: ownerToken });
  assert(botGoneStatus === 404, `deleted bot still visible: ${botGoneStatus}`);

  const { status: tokenAuthStatus } = await api('/api/bots/me/sessions', {
    token: botToken,
  });
  assert(tokenAuthStatus === 401, `revoked bot token still works: ${tokenAuthStatus}`);

  const { body: roomAfterBotDelete } = await api<{
    members: Array<{ id: string }>;
  }>(`/api/rooms/${roomId}`, { token: ownerToken });
  assert(
    !roomAfterBotDelete.members.some((m) => m.id === botId),
    'bot membership lingered after delete',
  );

  const { status: otherDeleteRoomStatus } = await api(`/api/rooms/${roomId}`, {
    method: 'DELETE',
    token: otherToken,
  });
  assert(
    otherDeleteRoomStatus === 403,
    `non-owner room delete expected 403, got ${otherDeleteRoomStatus}`,
  );

  const { status: deleteRoomStatus } = await api(`/api/rooms/${roomId}`, {
    method: 'DELETE',
    token: ownerToken,
  });
  assert(deleteRoomStatus === 200, `room delete failed: ${deleteRoomStatus}`);

  const { status: roomGoneStatus } = await api(`/api/rooms/${roomId}`, {
    token: ownerToken,
  });
  assert(roomGoneStatus === 404, `deleted room still visible: ${roomGoneStatus}`);

  console.log('SMOKE OK — room/bot rename + delete (owner-only, cascades)');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
