/**
 * Deleting messages removes them from SQLite and leaves the bot CLI session.
 * Run: npx tsx apps/server/scripts/test-message-delete.ts
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-delete-'));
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
const { insertMessage, deleteRoomMessages, listRoomMessages } = await import(
  '../src/repos/messages.ts'
);

initDb();
const db = getDb();
const now = '2026-12-15T00:00:00.000Z';
db.prepare(
  `INSERT INTO users (id, username, display_name, password_hash, created_at)
   VALUES (?, ?, ?, ?, ?)`,
).run('user_1', 'u', 'U', 'x', now);
db.prepare(
  `INSERT INTO rooms (id, name, visibility, created_by, created_at)
   VALUES (?, ?, 'public', ?, ?)`,
).run('room_1', 'R', 'user_1', now);
db.prepare(
  `INSERT INTO rooms (id, name, visibility, created_by, created_at)
   VALUES (?, ?, 'public', ?, ?)`,
).run('room_2', 'Other', 'user_1', now);
db.prepare(
  `INSERT INTO bots (
     id, name, token_hash, token_prefix, capabilities_json, auto_act, created_at, updated_at
   ) VALUES (?, ?, ?, ?, '[]', 'mention', ?, ?)`,
).run('bot_a', 'A', 'hash', 'chtb', now, now);

const human = { id: 'user_1', kind: 'user' as const, displayName: 'U' };

function stamp(id: string, createdAt: string): void {
  db.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(createdAt, id);
}

const first = insertMessage({
  roomId: 'room_1',
  sender: human,
  text: 'first',
  mentions: [{ id: 'bot_a', kind: 'bot', displayName: 'A' }],
});
const second = insertMessage({ roomId: 'room_1', sender: human, text: 'second' });
const third = insertMessage({ roomId: 'room_1', sender: human, text: 'third' });
const later = insertMessage({ roomId: 'room_1', sender: human, text: 'later' });
const other = insertMessage({ roomId: 'room_2', sender: human, text: 'keep' });
stamp(first.id, '2026-12-15T00:00:01.000Z');
stamp(second.id, '2026-12-15T00:00:02.000Z');
stamp(third.id, '2026-12-15T00:00:03.000Z');
stamp(later.id, '2026-12-15T00:00:04.000Z');

db.prepare(
  `INSERT INTO bot_reply_claims (bot_id, inbound_message_id, created_at) VALUES (?, ?, ?)`,
).run('bot_a', first.id, now);
db.prepare(
  `INSERT INTO bot_sessions (
     bot_id, room_id, thread_id, runtime_session_id, last_seen_message_id, created_at, updated_at
   ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
).run('bot_a', 'room_1', 'thread-keep', 'cli-session-keep', first.id, now, now);

const one = deleteRoomMessages('room_1', second.id, 'one');
assert.deepEqual(one, [second.id]);
assert.deepEqual(
  listRoomMessages('room_1', 50).map((message) => message.text),
  ['first', 'third', 'later'],
);

const earlier = deleteRoomMessages('room_1', third.id, 'earlier');
assert.deepEqual(earlier, [first.id, third.id]);
assert.deepEqual(
  listRoomMessages('room_1', 50).map((message) => message.text),
  ['later'],
  'later messages stay',
);
assert.equal(listRoomMessages('room_2', 50)[0]?.id, other.id);

const session = db
  .prepare(
    `SELECT thread_id, runtime_session_id, last_seen_message_id FROM bot_sessions WHERE bot_id = ?`,
  )
  .get('bot_a') as {
  thread_id: string;
  runtime_session_id: string;
  last_seen_message_id: string;
};
assert.equal(session.thread_id, 'thread-keep');
assert.equal(session.runtime_session_id, 'cli-session-keep');
assert.equal(session.last_seen_message_id, first.id);
const claims = db.prepare(`SELECT COUNT(*) AS n FROM bot_reply_claims`).get() as { n: number };
assert.equal(Number(claims.n), 0);

assert.equal(deleteRoomMessages('room_1', 'missing', 'one'), undefined);
assert.deepEqual(deleteRoomMessages('room_1', later.id, 'earlier'), [later.id]);
assert.deepEqual(listRoomMessages('room_1', 50), []);

closeDb();
console.log('test-message-delete: ok');
