/**
 * Store checks for human↔bot continuity (temp DB).
 * Run: npx tsx apps/server/scripts/test-continuity-store.ts
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ActorRef, RoomMessage } from '@chatao/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-continuity-'));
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

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { getActiveInterlocutor } = await import('../src/repos/active-interlocutor.ts');
const { insertMessage } = await import('../src/repos/messages.ts');
const {
  buildAutoActContextForMessage,
  updateActiveInterlocutorAfterMessage,
} = await import('../src/ws/auto-act-context.ts');

initDb();
const db = getDb();
const now = '2026-01-01T00:00:00.000Z';

db.prepare(
  `INSERT INTO users (id, username, display_name, password_hash, created_at)
   VALUES (?, ?, ?, ?, ?)`,
).run('user_1', 'ada', 'Ada', 'x', now);
db.prepare(
  `INSERT INTO users (id, username, display_name, password_hash, created_at)
   VALUES (?, ?, ?, ?, ?)`,
).run('user_2', 'bob', 'Bob', 'x', now);
db.prepare(
  `INSERT INTO rooms (id, name, visibility, created_by, created_at)
   VALUES (?, ?, 'public', ?, ?)`,
).run('room_1', 'R', 'user_1', now);

for (const bot of [
  ['bot_a', 'Clip'],
  ['bot_b', 'Proof'],
  ['bot_c', 'Other'],
] as const) {
  db.prepare(
    `INSERT INTO bots (id, name, token_hash, token_prefix, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(bot[0], bot[1], `hash-${bot[0]}`, 'chtb', now, now);
}

const human: ActorRef = { id: 'user_1', kind: 'user', displayName: 'Ada' };
const bob: ActorRef = { id: 'user_2', kind: 'user', displayName: 'Bob' };
const botA: ActorRef = { id: 'bot_a', kind: 'bot', displayName: 'Clip' };
const botB: ActorRef = { id: 'bot_b', kind: 'bot', displayName: 'Proof' };
const botC: ActorRef = { id: 'bot_c', kind: 'bot', displayName: 'Other' };

let n = 0;
function turn(
  sender: ActorRef,
  text: string,
  extra: Partial<RoomMessage> = {},
): ReturnType<typeof buildAutoActContextForMessage> {
  n += 1;
  const message: RoomMessage = {
    id: extra.id ?? `m${n}`,
    roomId: 'room_1',
    sender,
    text,
    createdAt: now,
    ...extra,
  };
  const ctx = buildAutoActContextForMessage(message);
  updateActiveInterlocutorAfterMessage(message);
  return ctx;
}

function active(): string | undefined {
  return getActiveInterlocutor('room_1', human.id)?.bot_id;
}

const mentioned = turn(human, '@Clip', {
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Clip' }],
});
assert.equal(mentioned.activeBotId, undefined);
assert.equal(active(), 'bot_a', 'first @ sets the active bot');

const firstPlain = turn(human, 'one more thing');
assert.equal(firstPlain.activeBotId, 'bot_a');
assert.equal(active(), 'bot_a', 'first plain message keeps the bot');

const secondPlain = turn(human, 'and another');
assert.equal(secondPlain.activeBotId, 'bot_a');
assert.equal(active(), 'bot_a', 'later plain messages keep the bot');

const toPerson = turn(human, '@Bob', {
  mentions: [{ id: 'user_2', kind: 'user', displayName: 'Bob' }],
});
assert.equal(toPerson.activeBotId, undefined, 'ending @ does not advertise the previous bot');
assert.equal(active(), undefined, '@ of another person clears continuity');

const afterEnd = turn(human, 'still here?');
assert.equal(afterEnd.activeBotId, undefined);
assert.equal(active(), undefined, 'a later plain message does not revive a cleared bot');

turn(human, '@Clip again', {
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Clip' }],
});
assert.equal(active(), 'bot_a');

const switched = turn(human, '@Proof', {
  mentions: [{ id: 'bot_b', kind: 'bot', displayName: 'Proof' }],
});
assert.equal(switched.activeBotId, undefined, 'switching @ does not advertise the previous bot');
assert.equal(active(), 'bot_b', '@ of another bot switches continuity');

const parent = insertMessage({
  roomId: 'room_1',
  sender: botA,
  text: 'prior',
});
const replied = turn(human, 'following that', { replyToMessageId: parent.id });
assert.equal(replied.replyToBotId, 'bot_a');
assert.equal(active(), 'bot_a', 'reply-to a bot with no @ sets that bot');

turn(botC, 'unrelated');
assert.equal(active(), undefined, 'another bot speaking clears continuity');

turn(human, '@Clip', {
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'Clip' }],
});
turn(botA, 'still here');
assert.equal(active(), 'bot_a', 'the active bot speaking does not clear continuity');

turn(bob, 'excuse me');
assert.equal(active(), undefined, 'another human speaking clears continuity');

turn(botB, 'hello from a bot');
assert.equal(
  getActiveInterlocutor('room_1', human.id),
  undefined,
  'a bot message does not grant continuity',
);

closeDb();
console.log('continuity store ok');
