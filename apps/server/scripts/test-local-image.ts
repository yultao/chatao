/**
 * Authenticated local image route: image bytes only, no traversal.
 * Run: npm run test:local-image -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-local-image-'));
process.env.CHATAO_DB = path.join(dir, 't.sqlite');
process.env.CHATAO_SEED = '0';

const { initDb, closeDb } = await import('../src/db/index.ts');
const { migrateSchema } = await import('../src/db/migrate.ts');
const { createSession, createUser } = await import('../src/repos/users.ts');
const { createApp } = await import('../src/http/app.ts');
const { readLocalImage, resolveLocalImagePath } = await import('../src/http/local-image.ts');

initDb();
migrateSchema();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const GIF = Buffer.from('GIF89a', 'ascii');
const WEBP = Buffer.alloc(12);
WEBP.write('RIFF', 0, 'ascii');
WEBP.write('WEBP', 8, 'ascii');
const AVIF = Buffer.alloc(16);
AVIF.write('ftyp', 4, 'ascii');
AVIF.write('avif', 8, 'ascii');

const pngPath = path.join(dir, 'cat.png');
const jpegPath = path.join(dir, 'cat.jpeg');
const gifPath = path.join(dir, 'cat.gif');
const webpPath = path.join(dir, 'cat.webp');
const avifPath = path.join(dir, 'cat.avif');
const textPath = path.join(dir, 'notes.png');
const svgPath = path.join(dir, 'icon.svg');
const linkPath = path.join(dir, 'link.png');
const dirPath = path.join(dir, 'folder.png');
writeFileSync(pngPath, PNG);
writeFileSync(jpegPath, JPEG);
writeFileSync(gifPath, GIF);
writeFileSync(webpPath, WEBP);
writeFileSync(avifPath, AVIF);
writeFileSync(textPath, 'not an image');
writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
symlinkSync(pngPath, linkPath);
mkdirSync(dirPath);

const user = createUser({ username: 'image-user', password: 'secret' });
const session = createSession(user.id);

assert.equal(resolveLocalImagePath(pngPath).ok, true);
assert.equal(resolveLocalImagePath('/tmp/foo/../../etc/passwd.png').ok, false);
assert.equal(resolveLocalImagePath('../cat.png').ok, false);
assert.equal(resolveLocalImagePath('cat.png').ok, false);
assert.equal(resolveLocalImagePath('file:///tmp/cat.png').ok, false);
assert.equal(resolveLocalImagePath('https://cdn.example.com/cat.png').ok, false);
assert.equal(resolveLocalImagePath('javascript:alert(1)').ok, false);
assert.equal(resolveLocalImagePath(svgPath).ok, false);
assert.equal(resolveLocalImagePath(`${pngPath}\0`).ok, false);
assert.equal(resolveLocalImagePath('/tmp/a.png/../../../etc/shadow.png').ok, false);

const home = resolveLocalImagePath('~/Pictures/cat.png');
assert.equal(home.ok, true);
if (home.ok) assert.equal(home.filePath, path.resolve(homedir(), 'Pictures/cat.png'));

const png = readLocalImage(pngPath);
assert.equal(png.ok, true);
if (png.ok) {
  assert.equal(png.contentType, 'image/png');
  assert.equal(png.bytes.equals(PNG), true);
}
const jpeg = readLocalImage(jpegPath);
assert.equal(jpeg.ok && jpeg.contentType, 'image/jpeg');
const gif = readLocalImage(gifPath);
assert.equal(gif.ok && gif.contentType, 'image/gif');
const webp = readLocalImage(webpPath);
assert.equal(webp.ok && webp.contentType, 'image/webp');
const avif = readLocalImage(avifPath);
assert.equal(avif.ok && avif.contentType, 'image/avif');

const fake = readLocalImage(textPath);
assert.equal(fake.ok, false);
if (!fake.ok) assert.equal(fake.error, 'not_image');
const linked = readLocalImage(linkPath);
assert.equal(linked.ok, false);
if (!linked.ok) assert.equal(linked.error, 'not_image');
const folder = readLocalImage(dirPath);
assert.equal(folder.ok, false);
if (!folder.ok) assert.equal(folder.error, 'not_image');
const missing = readLocalImage(path.join(dir, 'missing.png'));
assert.equal(missing.ok, false);
if (!missing.ok) assert.equal(missing.status, 404);
writeFileSync(path.join(dir, 'secret.png'), PNG);
mkdirSync(path.join(dir, 'nested'));
const traversal = readLocalImage(`${path.join(dir, 'nested')}/../secret.png`);
assert.equal(traversal.ok, false);
if (!traversal.ok) assert.equal(traversal.status, 400);

const app = createApp();
const server: Server = createServer(app);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (address == null || typeof address === 'string') throw new Error('no port');
const port = address.port;

async function get(filePath: string | null, token?: string): Promise<Response> {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const query = filePath == null ? '' : `?path=${encodeURIComponent(filePath)}`;
  return fetch(`http://127.0.0.1:${port}/api/local-images${query}`, { headers });
}

try {
  const anon = await get(pngPath);
  assert.equal(anon.status, 401);

  const bot = await get(pngPath, 'chtb_not-a-user');
  assert.equal(bot.status, 401);

  const ok = await get(pngPath, session.token);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/png');
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  const body = Buffer.from(await ok.arrayBuffer());
  assert.equal(body.equals(PNG), true);

  const denied = await get(`${path.join(dir, 'nested')}/../secret.png`, session.token);
  assert.equal(denied.status, 400);
  const deniedBody = (await denied.json()) as { error?: string };
  assert.equal(deniedBody.error, 'invalid_path');

  const notImage = await get(textPath, session.token);
  assert.equal(notImage.status, 400);
  const symlink = await get(linkPath, session.token);
  assert.equal(symlink.status, 400);
  const scheme = await get('file:///etc/passwd.png', session.token);
  assert.equal(scheme.status, 400);
  const missingHttp = await get(path.join(dir, 'nope.png'), session.token);
  assert.equal(missingHttp.status, 404);
  const noQuery = await get(null, session.token);
  assert.equal(noQuery.status, 400);
} finally {
  server.close();
  await once(server, 'close');
  closeDb();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-local-image: ok');
