/**
 * No automatic server export file writes on message delivery, and
 * manual HTTP export still working (never overwriting).
 * Run: npm run test:manual-export -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-manual-export-'));
const exportDir = path.join(dir, 'exports');
mkdirSync(path.join(exportDir, 'chatao'), { recursive: true });

process.env.CHATAO_DB = path.join(dir, 't.sqlite');
// Explicit test configuration: server code has no defaults.
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';

process.env.CHATAO_EXPORT_DIR = exportDir;
process.env.CHATAO_CONFIG = path.join(dir, 'no-config.json');
process.env.CHATAO_SEED = '0';

const { initDb, closeDb } = await import('../src/db/index.ts');
const { createSession, createUser } = await import('../src/repos/users.ts');
const { createRoom } = await import('../src/repos/rooms.ts');
const { createApp } = await import('../src/http/app.ts');

initDb();

const user = createUser({ username: 'owner', password: 'secret', displayName: 'Owner' });
const session = createSession(user.id);

const room = createRoom({ name: 'Devs', createdBy: user.id });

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
  // A durable message is delivered, and the server writes no
  // automatic export file.
  const sent = await api(`/api/rooms/${room.id}/messages`, {
    method: 'POST',
    body: { text: 'Export this segment manually' },
  });
  assert.equal(sent.status, 201, 'message delivery works');
  const listed = await api(`/api/rooms/${room.id}/messages`);
  assert.equal(listed.status, 200);
  const messages = listed.body.messages as Array<{ text?: string }>;
  assert.ok(
    messages.some((m) => m.text === 'Export this segment manually'),
    'stored message is readable after send',
  );
  assert.deepEqual(listExportFiles(), [], 'server writes no automatic export files');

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

console.log('test-manual-export: ok');
