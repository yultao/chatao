/**
 * Profile update: PATCH /api/auth/me changes displayName (username is
 * not changeable through it), rejects empty displayName, and a bad
 * field applies nothing.
 * Run: npm run test:profile -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-profile-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';
process.env.CHATAO_SEED = '0';

const { initDb, closeDb } = await import('../src/db/index.ts');
const { createSession, createUser, getUserById } = await import('../src/repos/users.ts');
const { createApp } = await import('../src/http/app.ts');

initDb();
const user = createUser({ username: 'admin', password: 'admin-pass', displayName: 'admin', role: 'admin' });
const token = createSession(user.id).token;

const server: Server = createServer(createApp());
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (address == null || typeof address === 'string') throw new Error('no port');
const base = `http://127.0.0.1:${address.port}`;

async function patch(body: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}/api/auth/me`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

// Display name changes; username in the payload is ignored.
let r = await patch({ displayName: 'Admin', username: 'root' });
assert.equal(r.status, 200);
assert.equal(r.json.user.displayName, 'Admin');
assert.equal(r.json.user.username, 'admin');
assert.equal(getUserById(user.id)?.display_name, 'Admin');
assert.equal(getUserById(user.id)?.username, 'admin');

// Empty / blank / non-string display name rejected, nothing applied.
for (const bad of ['', '   ', 42, null]) {
  r = await patch({ displayName: bad });
  assert.equal(r.status, 400, `displayName ${JSON.stringify(bad)}`);
  assert.equal(getUserById(user.id)?.display_name, 'Admin');
}

// Trimmed on save.
r = await patch({ displayName: '  George  ' });
assert.equal(r.status, 200);
assert.equal(r.json.user.displayName, 'George');

// Empty payload still 400.
r = await patch({});
assert.equal(r.status, 400);

server.close();
closeDb();
console.log('profile ok');
