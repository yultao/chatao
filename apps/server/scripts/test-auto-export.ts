/**
 * Room autoExport flag, no automatic server file writes, and manual
 * HTTP export still working.
 * Run: npm run test:auto-export -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-auto-export-'));
const exportDir = path.join(dir, 'exports');
mkdirSync(path.join(exportDir, 'chatao'), { recursive: true });

process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_EXPORT_DIR = exportDir;
process.env.CHATAO_CONFIG = path.join(dir, 'no-config.json');
process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { createSession, createUser } = await import('../src/repos/users.ts');
const { createRoom, getRoomById } = await import('../src/repos/rooms.ts');
const { createApp } = await import('../src/http/app.ts');

initDb();

// Migration: an existing DB without auto_export gains it, default off.
getDb().exec(`ALTER TABLE rooms DROP COLUMN auto_export`);
const now = '2026-12-20T00:00:00.000Z';
getDb()
  .prepare(
    `INSERT INTO users (id, username, display_name, password_hash, created_at)
     VALUES ('user_legacy', 'legacy', 'Legacy', 'x', ?)`,
  )
  .run(now);
getDb()
  .prepare(
    `INSERT INTO rooms (id, name, visibility, created_by, created_at)
     VALUES ('room_legacy', 'Legacy', 'public', 'user_legacy', ?)`,
  )
  .run(now);
migrateSchema();
assert.equal(getRoomById('room_legacy')?.autoExport, false, 'migration defaults auto_export off');

const user = createUser({ username: 'george', password: 'secret', displayName: 'George' });
const session = createSession(user.id);

assert.equal(createRoom({ name: 'Quiet default', createdBy: user.id }).autoExport, false);
const room = createRoom({ name: 'Devs', createdBy: user.id, autoExport: true });
assert.equal(room.autoExport, true);

function listExportFiles(): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(exportDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const file of readdirSync(path.join(exportDir, entry.name))) {
      out.push(`${entry.name}/${file}`);
    }
  }
  return out.sort();
}

const app = createApp();
const httpServer = createServer(app);
httpServer.listen(0, '127.0.0.1');
await once(httpServer, 'listening');
const httpPort = (httpServer.address() as { port: number }).port;
async function api(
  apiPath: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`http://127.0.0.1:${httpPort}${apiPath}`, {
    method: opts.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${session.token}`,
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

try {
  const quietRoom = createRoom({ name: 'Quiet', createdBy: user.id });
  assert.equal(quietRoom.autoExport, false);
  const patchedOff = await api(`/api/rooms/${quietRoom.id}`, {
    method: 'PATCH',
    body: { autoExport: false },
  });
  assert.equal(patchedOff.status, 200);
  assert.equal((patchedOff.body.room as { autoExport: boolean }).autoExport, false);

  const badPatch = await api(`/api/rooms/${quietRoom.id}`, {
    method: 'PATCH',
    body: { autoExport: 'no' },
  });
  assert.equal(badPatch.status, 400);

  const patchedOn = await api(`/api/rooms/${quietRoom.id}`, {
    method: 'PATCH',
    body: { autoExport: true },
  });
  assert.equal(patchedOn.status, 200);
  assert.equal((patchedOn.body.room as { autoExport: boolean }).autoExport, true);
  assert.equal(getRoomById(quietRoom.id)?.autoExport, true);

  // Opted-in room: a durable message is delivered, and the server writes
  // no automatic export file.
  const sent = await api(`/api/rooms/${room.id}/messages`, {
    method: 'POST',
    body: { text: 'Implement auto-export for chatao segments' },
  });
  assert.equal(sent.status, 201, 'message delivery still works on an autoExport room');
  const listed = await api(`/api/rooms/${room.id}/messages`);
  assert.equal(listed.status, 200);
  const messages = listed.body.messages as Array<{ text?: string }>;
  assert.ok(
    messages.some((m) => m.text === 'Implement auto-export for chatao segments'),
    'stored message is readable after send',
  );
  assert.deepEqual(
    listExportFiles().filter((f) => f.startsWith('_inbox/')),
    [],
    'server writes no automatic export files',
  );

  // Manual export still works, never overwriting.
  const folders = await api('/api/export/folders');
  assert.equal(folders.status, 200);
  assert.ok((folders.body.folders as string[]).includes('chatao'));
  const manual = await api('/api/export/timeline', {
    method: 'POST',
    body: { folder: 'chatao', filename: 'manual-note.md', content: '# Manual\n\nhello\n' },
  });
  assert.equal(manual.status, 200);
  assert.equal(manual.body.filename, 'manual-note.md');
  const manualAgain = await api('/api/export/timeline', {
    method: 'POST',
    body: { folder: 'chatao', filename: 'manual-note.md', content: '# Manual 2\n' },
  });
  assert.equal(manualAgain.body.filename, 'manual-note-2.md');
  assert.ok(existsSync(path.join(exportDir, 'chatao', 'manual-note.md')));
  assert.ok(existsSync(path.join(exportDir, 'chatao', 'manual-note-2.md')));
} finally {
  httpServer.close();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-auto-export: ok');
