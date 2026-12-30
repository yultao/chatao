/**
 * A bot already connected stays offline in a room created later
 * unless invite subscribes that live socket. Same online presence as room.join.
 *
 * Run: npm run test:invite-presence -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MessageTypes, type PresenceChangedPayload, type RoomJoinedPayload } from '@chatao/protocol';
import type { WebSocket } from 'ws';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-invite-presence-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
// Explicit test configuration: server code has no defaults.
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';

process.env.CHATAO_SEED = '0';

const { initDb, closeDb } = await import('../src/db/index.ts');
const { createBot, botToActor } = await import('../src/repos/bots.ts');
const { addRoomMember, createRoom } = await import('../src/repos/rooms.ts');
const { createUser, userToActor } = await import('../src/repos/users.ts');
const { hub } = await import('../src/ws/hub.ts');
const { joinConnectedActorToRoom } = await import('../src/ws/handler.ts');

initDb();

type FakeSocket = WebSocket & { sent: string[] };

function fakeSocket(): FakeSocket {
  const sent: string[] = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    sent,
    on() {},
    send(data: string) {
      sent.push(String(data));
    },
    close() {
      socket.readyState = 3;
    },
  };
  return socket as unknown as FakeSocket;
}

function frames(socket: FakeSocket): Array<{ type: string; payload: unknown }> {
  return socket.sent.map((raw) => JSON.parse(raw) as { type: string; payload: unknown });
}

const user = createUser({
  username: 'invite_presence_user',
  password: 'pass1234',
  displayName: 'Invite Human',
});
const { bot } = createBot({
  name: 'Live Echo',
  createdBy: user.id,
  description: 'Already connected',
});
const { bot: offlineBot } = createBot({
  name: 'Down Echo',
  createdBy: user.id,
});

const seeded = createRoom({ name: 'Seeded', createdBy: user.id });
const created = createRoom({ name: 'New room', createdBy: user.id });

const humanSocket = fakeSocket();
const botSocket = fakeSocket();
const human = hub.attach(humanSocket, 'user', userToActor(user));
const liveBot = hub.attach(botSocket, 'bot', botToActor(bot));

// Connected bot is online in the room it joined at startup, not in the new room.
hub.subscribe(liveBot.id, seeded.id);
hub.subscribe(human.id, created.id);
assert.equal(
  hub.listOnlineActors(created.id).some((actor) => actor.id === bot.id),
  false,
  'new room has no live bot subscription before invite',
);

addRoomMember({
  roomId: created.id,
  actorId: bot.id,
  actorKind: 'bot',
  displayName: bot.name,
});
const humanFramesBefore = humanSocket.sent.length;
const botFramesBefore = botSocket.sent.length;
joinConnectedActorToRoom(bot.id, created.id);

assert.equal(
  hub.listOnlineActors(created.id).some((actor) => actor.id === bot.id),
  true,
  'invited connected bot is online in the new room',
);

const botJoined = frames(botSocket)
  .slice(botFramesBefore)
  .filter((frame) => frame.type === MessageTypes.RoomJoined);
assert.equal(botJoined.length, 1, 'bot receives one room.joined for the invite');
assert.equal((botJoined[0]!.payload as RoomJoinedPayload).roomId, created.id);

const humanPresence = frames(humanSocket)
  .slice(humanFramesBefore)
  .filter((frame) => frame.type === MessageTypes.PresenceChanged)
  .map((frame) => frame.payload as PresenceChangedPayload);
assert.ok(
  humanPresence.some((payload) => payload.actor.id === bot.id && payload.status === 'online'),
  'human already in the room sees the invited bot online',
);

const joinedAfter = frames(botSocket).filter((frame) => frame.type === MessageTypes.RoomJoined).length;
joinConnectedActorToRoom(bot.id, created.id);
const joinedNow = frames(botSocket).filter((frame) => frame.type === MessageTypes.RoomJoined).length;
assert.equal(joinedNow, joinedAfter, 'a second invite does not replay room.joined');

addRoomMember({
  roomId: created.id,
  actorId: offlineBot.id,
  actorKind: 'bot',
  displayName: offlineBot.name,
});
joinConnectedActorToRoom(offlineBot.id, created.id);
assert.equal(
  hub.listOnlineActors(created.id).some((actor) => actor.id === offlineBot.id),
  false,
  'a bot with no live socket stays offline',
);

const lateSocket = fakeSocket();
const late = hub.attach(lateSocket, 'user', userToActor(user));
hub.subscribe(late.id, created.id);
hub.syncPresence(late.id, created.id);
const lateOnline = frames(lateSocket)
  .filter((frame) => frame.type === MessageTypes.PresenceChanged)
  .map((frame) => frame.payload as PresenceChangedPayload)
  .filter((payload) => payload.status === 'online')
  .map((payload) => payload.actor.id);
assert.ok(lateOnline.includes(bot.id), 'late joiner snapshot includes the invited bot');
assert.equal(lateOnline.includes(offlineBot.id), false);

hub.detach(human.id);
hub.detach(liveBot.id);
hub.detach(late.id);
closeDb();

console.log('OK — invited connected bot is online; disconnected bot stays offline');
