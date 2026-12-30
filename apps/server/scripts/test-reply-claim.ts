/**
 * One durable reply per bot per inbound message.
 * Run: npm run test:reply-claim -w @chatao/server
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-claim-'));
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
const { insertMessage, IdempotencyConflictError, ReplyAlreadySentError } = await import(
  '../src/repos/messages.ts'
);

initDb();
const db = getDb();
const now = new Date().toISOString();
db.prepare(
  `INSERT INTO users (id, username, display_name, password_hash, created_at)
   VALUES (?, ?, ?, ?, ?)`,
).run('user_1', 'u', 'U', 'x', now);
db.prepare(
  `INSERT INTO rooms (id, name, visibility, created_by, created_at)
   VALUES (?, ?, 'public', ?, ?)`,
).run('room_1', 'R', 'user_1', now);

const human = { id: 'user_1', kind: 'user' as const, displayName: 'U' };
const botA = { id: 'bot_a', kind: 'bot' as const, displayName: 'A' };
const botB = { id: 'bot_b', kind: 'bot' as const, displayName: 'B' };

const inbound = insertMessage({ roomId: 'room_1', sender: human, text: 'hi' });
const first = insertMessage({
  roomId: 'room_1',
  sender: botA,
  text: 'one',
  replyToMessageId: inbound.id,
  clientMessageId: 'c1',
});
assert.equal(first.text, 'one');

assert.throws(
  () =>
    insertMessage({
      roomId: 'room_1',
      sender: botA,
      text: 'two',
      replyToMessageId: inbound.id,
      clientMessageId: 'c2',
    }),
  (err) => err instanceof ReplyAlreadySentError,
);

const other = insertMessage({
  roomId: 'room_1',
  sender: botB,
  text: 'b',
  replyToMessageId: inbound.id,
  clientMessageId: 'c3',
});
assert.equal(other.text, 'b');

assert.throws(
  () =>
    insertMessage({
      roomId: 'room_1',
      sender: botA,
      text: 'replay',
      replyToMessageId: inbound.id,
      clientMessageId: 'c1',
    }),
  (err) => err instanceof IdempotencyConflictError,
);

let missingFailed = false;
try {
  insertMessage({
    roomId: 'room_1',
    sender: botA,
    text: 'missing parent',
    replyToMessageId: 'msg_missing',
    clientMessageId: 'c4',
  });
} catch (err) {
  missingFailed = true;
  assert.equal(err instanceof ReplyAlreadySentError, false);
}
assert.equal(missingFailed, true);
const dangling = db
  .prepare(`SELECT COUNT(*) AS n FROM bot_reply_claims WHERE inbound_message_id = ?`)
  .get('msg_missing') as { n: number };
assert.equal(Number(dangling.n), 0);

const inboundBad = insertMessage({ roomId: 'room_1', sender: human, text: 'bad' });
let mentionFailed = false;
try {
  insertMessage({
    roomId: 'room_1',
    sender: botA,
    text: 'bad mention',
    replyToMessageId: inboundBad.id,
    clientMessageId: 'bad',
    mentions: [{ id: 'x', kind: 'nope' as 'bot' }],
  });
} catch (err) {
  mentionFailed = true;
  assert.equal(err instanceof ReplyAlreadySentError, false);
}
assert.equal(mentionFailed, true);
const recovered = insertMessage({
  roomId: 'room_1',
  sender: botA,
  text: 'recovered',
  replyToMessageId: inboundBad.id,
  clientMessageId: 'good',
});
assert.equal(recovered.text, 'recovered');

insertMessage({
  roomId: 'room_1',
  sender: human,
  text: 'h1',
  replyToMessageId: inbound.id,
});
insertMessage({
  roomId: 'room_1',
  sender: human,
  text: 'h2',
  replyToMessageId: inbound.id,
});

closeDb();
console.log('reply claim ok');
