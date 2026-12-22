/**
 * Auto-export: quiescence debounce, capture to _inbox only with
 * `classification: null` (the server is a pure chatroom — filing into
 * project folders is a separate bot's job, not this server), per-room
 * opt-in, idempotent re-export on
 * late replies (removing any previously filed copy), force-close on a
 * new human root, in-flight gate, and manual export still working
 * over HTTP.
 * Run: npm run test:auto-export -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-auto-export-'));
const exportDir = path.join(dir, 'exports');
mkdirSync(path.join(exportDir, 'chatao'), { recursive: true });

process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_EXPORT_DIR = exportDir;
process.env.CHATAO_CONFIG = path.join(dir, 'no-config.json');
process.env.CHATAO_SEED = '0';
process.env.CHATAO_AUTO_EXPORT_DEBOUNCE_MS = '60';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { createSession, createUser } = await import('../src/repos/users.ts');
const { createRoom, getRoomById } = await import('../src/repos/rooms.ts');
const { insertMessage } = await import('../src/repos/messages.ts');
const { notifyDurableMessage, flushPendingAutoExports } = await import(
  '../src/export/auto-export.ts'
);
const { hub } = await import('../src/ws/hub.ts');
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
getDb()
  .prepare(
    `INSERT INTO bots (id, name, token_hash, token_prefix, capabilities_json, auto_act, created_at, updated_at)
     VALUES ('bot_a', 'Coder', 'hash', 'chtb', '[]', 'mention', ?, ?)`,
  )
  .run(now, now);

assert.equal(createRoom({ name: 'Quiet default', createdBy: user.id }).autoExport, false);
const room = createRoom({ name: 'Devs', createdBy: user.id, autoExport: true });
assert.equal(room.autoExport, true);
const human = { id: user.id, kind: 'user' as const, displayName: 'George' };
const bot = { id: 'bot_a', kind: 'bot' as const, displayName: 'Coder' };

function send(
  roomId: string,
  sender: typeof human | typeof bot,
  text: string,
  correlationId: string,
  mentions?: Array<{ id: string; kind: 'bot'; displayName: string }>,
) {
  const message = insertMessage({
    roomId,
    sender,
    text,
    correlationId,
    ...(mentions ? { mentions } : {}),
  });
  notifyDurableMessage(message);
  return message;
}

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

function filesForSegment(correlationId: string): string[] {
  return listExportFiles().filter((rel) =>
    readFileSync(path.join(exportDir, rel), 'utf8').includes(`segment: ${correlationId}`),
  );
}

async function waitFor(label: string, predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for ${label}; files=${listExportFiles().join(', ')}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// (1) Capture lands in _inbox only, unclassified. The server never
// files into a project folder and never calls a model.
const root1 = send(room.id, human, 'Implement auto-export for chatao segments', 'corr-1', [
  { id: 'bot_a', kind: 'bot', displayName: 'Coder' },
]);
send(room.id, bot, 'Done: segments export after quiescence.', 'corr-1');
await waitFor('corr-1 in _inbox', () => filesForSegment('corr-1')[0]?.startsWith('_inbox/'));
const [file1] = filesForSegment('corr-1');
assert.ok(file1!.startsWith('_inbox/'), `expected _inbox capture, got ${file1}`);
assert.match(file1!, /_inbox\/\d{4}-\d{2}-\d{2}-\d{4}-Devs-[0-9a-f]{8}\.md$/);
const md1 = readFileSync(path.join(exportDir, file1!), 'utf8');
assert.match(md1, /^---\nroom: Devs\ndate: .+\ntimeline: /m);
assert.ok(md1.includes(`timeline: ${root1.id}`));
assert.match(md1, /^messages: 2$/m);
assert.match(md1, /^auto: true$/m);
assert.match(md1, /^segment: corr-1$/m);
assert.match(md1, /^classification: null$/m);
assert.ok(md1.includes('Implement auto-export for chatao segments'), 'raw human text verbatim');
assert.ok(md1.includes('Done: segments export after quiescence.'), 'raw bot text verbatim');
assert.ok(md1.includes('```mermaid'), 'handoff graph present');
assert.deepEqual(
  listExportFiles().filter((f) => f.startsWith('chatao/')),
  [],
  'server files nothing into project folders',
);

// (2) Simulate the Curatao filing corr-1 into chatao/, then a late
// reply re-exports: same filename back in _inbox, classification reset
// to null, filed copy removed — never a duplicate.
const filedPath = path.join(exportDir, 'chatao', path.basename(file1!));
renameSync(path.join(exportDir, file1!), filedPath);
writeFileSync(
  filedPath,
  md1.replace(
    'classification: null',
    'classification:\n  folder: chatao\n  confidence: 0.92\n  model: qwen3\n  by: curatao',
  ),
);
send(room.id, bot, 'Late follow-up: also handles restarts.', 'corr-1');
await waitFor('corr-1 re-exported to _inbox', () => {
  const files = filesForSegment('corr-1');
  return (
    files.length === 1 &&
    files[0]!.startsWith('_inbox/') &&
    readFileSync(path.join(exportDir, files[0]!), 'utf8').includes('messages: 3')
  );
});
const [file1b] = filesForSegment('corr-1');
assert.equal(path.basename(file1b!), path.basename(file1!), 'same deterministic filename');
assert.ok(!existsSync(filedPath), 'previously filed copy removed on re-export');
const md1b = readFileSync(path.join(exportDir, file1b!), 'utf8');
assert.ok(md1b.includes('Late follow-up: also handles restarts.'));
assert.match(md1b, /^classification: null$/m, 're-export resets classification');

// In-flight gate + force-close: a bot in-flight in the room holds the
// debounce export; a new human root force-closes the previous segment.
const fakeSocket = {
  on: () => undefined,
  readyState: 1,
  OPEN: 1,
  send: () => undefined,
  close: () => undefined,
};
const botConn = hub.attach(fakeSocket as never, 'bot', bot);
hub.setInFlight(botConn.id, room.id, 'corr-5');
send(room.id, human, 'Long-running task', 'corr-5');
send(room.id, bot, 'Working on it…', 'corr-5');
await sleep(300);
assert.equal(filesForSegment('corr-5').length, 0, 'in-flight bot blocks quiescence export');
send(room.id, human, 'New question while that runs', 'corr-6');
await waitFor('corr-5 force-closed', () => filesForSegment('corr-5').length === 1);
hub.clearInFlight(botConn.id, room.id);
hub.detach(botConn.id, { announceOffline: false });
send(room.id, bot, 'Answer to the new question.', 'corr-6');
await waitFor('corr-6 exported', () => filesForSegment('corr-6').length === 1);

// (3) Default off: a new room exports nothing until PATCH autoExport=true.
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

  send(quietRoom.id, human, 'Do not export this', 'corr-quiet');
  send(quietRoom.id, bot, 'Noted, privately.', 'corr-quiet');
  await sleep(300);
  assert.equal(filesForSegment('corr-quiet').length, 0, 'default-off room exports nothing');

  const patchedOn = await api(`/api/rooms/${quietRoom.id}`, {
    method: 'PATCH',
    body: { autoExport: true },
  });
  assert.equal(patchedOn.status, 200);
  assert.equal((patchedOn.body.room as { autoExport: boolean }).autoExport, true);
  assert.equal(getRoomById(quietRoom.id)?.autoExport, true);
  send(quietRoom.id, human, 'Export this one', 'corr-loud');
  send(quietRoom.id, bot, 'Exported.', 'corr-loud');
  await waitFor('corr-loud exported', () => filesForSegment('corr-loud').length === 1);

  // (5) Manual export still works, never overwriting.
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
  await flushPendingAutoExports();
  httpServer.close();
  closeDb();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-auto-export: ok');
