/**
 * Attachments end to end: upload (human + bot), membership gates, message
 * linking (HTTP + bot WS), download with Range (human + bot member),
 * delete/clear cascade, and the startup orphan sweep. The retired
 * /api/local-images route is gone.
 * Run: npm run test:attachments -w @chatao/server
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';

const dir = mkdtempSync(path.join(tmpdir(), 'chatao-attachments-'));
const dbPath = path.join(dir, 't.sqlite');
const attachmentsOverride = path.join(dir, 'files');
process.env.CHATAO_DB = dbPath;
// Explicit test configuration: server code has no defaults.
process.env.HOST = '127.0.0.1';
process.env.PORT = '0';
process.env.CHATAO_EXPORT_DIR = path.join(dir, 'exports');
process.env.CHATAO_ATTACHMENTS_DIR = path.join(dir, 'attachments');
process.env.CHATAO_CORS_ORIGINS = '*';
process.env.COOKIE_SECURE = '0';
process.env.COOKIE_SAMESITE = 'lax';

process.env.CHATAO_ATTACHMENTS_DIR = attachmentsOverride;
process.env.CHATAO_SEED = '0';

const { initDb, closeDb, getDb } = await import('../src/db/index.ts');
const { createSession, createUser } = await import('../src/repos/users.ts');
const { createBot } = await import('../src/repos/bots.ts');
const { addRoomMember, createRoom } = await import('../src/repos/rooms.ts');
const { attachmentsDir, getAttachmentById, sweepOrphanAttachments } = await import(
  '../src/repos/attachments.ts'
);
const { createApp } = await import('../src/http/app.ts');
const { attachWebSocketServer } = await import('../src/ws/server.ts');

initDb();

// CHATAO_ATTACHMENTS_DIR is required; there is no default location.
assert.equal(attachmentsDir(), attachmentsOverride);
delete process.env.CHATAO_ATTACHMENTS_DIR;
assert.throws(() => attachmentsDir(), /CHATAO_ATTACHMENTS_DIR/);
process.env.CHATAO_ATTACHMENTS_DIR = attachmentsOverride;

const owner = createUser({ username: 'owner', password: 'pw-owner' });
const outsider = createUser({ username: 'outsider', password: 'pw-outsider' });
const ownerToken = createSession(owner.id).token;
const outsiderToken = createSession(outsider.id).token;
const room = createRoom({ name: 'Files', createdBy: owner.id });
const { bot, token: botToken } = createBot({ name: 'Helper', capabilities: [] });
addRoomMember({ roomId: room.id, actorId: bot.id, actorKind: 'bot', displayName: 'Helper' });
const { token: strangerBotToken } = createBot({ name: 'Stranger', capabilities: [] });

const server: Server = createServer(createApp());
const wss = attachWebSocketServer(server);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
if (address == null || typeof address === 'string') throw new Error('no port');
const base = `http://127.0.0.1:${address.port}`;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom', 'ascii'), Buffer.alloc(64, 7)]);

interface AttachmentRefJson {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
}

async function upload(
  token: string | undefined,
  input: { roomId?: string; filename: string; mimeType: string; body: Buffer },
): Promise<{ status: number; json: { attachment?: AttachmentRefJson; error?: string } }> {
  const headers: Record<string, string> = {
    'content-type': input.mimeType,
    'x-filename': encodeURIComponent(input.filename),
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${base}/api/rooms/${input.roomId ?? room.id}/attachments`, {
    method: 'POST',
    headers,
    body: input.body,
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as never };
}

async function postMessage(
  token: string,
  body: Record<string, unknown>,
): Promise<{ status: number; json: never }> {
  const res = await fetch(`${base}/api/rooms/${room.id}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as never };
}

function storedFile(attachmentId: string): string {
  const found = getAttachmentById(attachmentId);
  assert.ok(found, `attachment row ${attachmentId}`);
  return path.join(attachmentsOverride, found.storage_name);
}

let botWs: WebSocket | undefined;
try {
  // --- Upload: human + bot, kinds, unicode filename -------------------------
  const humanUpload = await upload(ownerToken, {
    filename: '猫.png',
    mimeType: 'image/png',
    body: PNG,
  });
  assert.equal(humanUpload.status, 201);
  const png = humanUpload.json.attachment!;
  assert.equal(png.filename, '猫.png');
  assert.equal(png.mimeType, 'image/png');
  assert.equal(png.sizeBytes, PNG.length);
  assert.equal(png.kind, 'image');
  assert.equal(existsSync(storedFile(png.id)), true);

  const botUpload = await upload(botToken, {
    filename: 'clip.mp4',
    mimeType: 'video/mp4',
    body: MP4,
  });
  assert.equal(botUpload.status, 201);
  const mp4 = botUpload.json.attachment!;
  assert.equal(mp4.kind, 'video');

  const botTextUpload = await upload(botToken, {
    filename: 'notes.txt',
    mimeType: 'text/plain',
    body: Buffer.from('hello file'),
  });
  assert.equal(botTextUpload.status, 201);
  assert.equal(botTextUpload.json.attachment!.kind, 'file');
  const botTxt = botTextUpload.json.attachment!;

  // --- Upload gates -----------------------------------------------------------
  assert.equal(
    (await upload(outsiderToken, { filename: 'x.png', mimeType: 'image/png', body: PNG })).status,
    403,
    'human non-member cannot upload',
  );
  assert.equal(
    (await upload(strangerBotToken, { filename: 'x.png', mimeType: 'image/png', body: PNG }))
      .status,
    403,
    'bot non-member cannot upload',
  );
  assert.equal(
    (await upload(undefined, { filename: 'x.png', mimeType: 'image/png', body: PNG })).status,
    401,
  );
  assert.equal(
    (await upload(ownerToken, { filename: 'empty.png', mimeType: 'image/png', body: Buffer.alloc(0) }))
      .status,
    400,
    'empty body rejected',
  );
  assert.equal(
    (
      await upload(ownerToken, {
        roomId: 'room_missing',
        filename: 'x.png',
        mimeType: 'image/png',
        body: PNG,
      })
    ).status,
    404,
  );
  const tooBig = await upload(ownerToken, {
    filename: 'big.bin',
    mimeType: 'application/octet-stream',
    body: Buffer.alloc(100 * 1024 * 1024 + 1),
  });
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.json.error, 'too_large');

  // --- Human message linking ----------------------------------------------------
  const sent = await postMessage(ownerToken, { text: 'look', attachmentIds: [png.id] });
  assert.equal(sent.status, 201);
  const sentMessage = (sent.json as { message: { id: string; attachments: AttachmentRefJson[] } })
    .message;
  assert.deepEqual(sentMessage.attachments, [png]);

  const plain = await postMessage(ownerToken, { text: 'no files' });
  assert.equal(plain.status, 201);
  assert.deepEqual(
    (plain.json as { message: { attachments: unknown[] } }).message.attachments,
    [],
    'attachments is always an array',
  );

  const listRes = await fetch(`${base}/api/rooms/${room.id}/messages`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  const listed = (await listRes.json()) as {
    messages: Array<{ id: string; attachments: AttachmentRefJson[] }>;
  };
  assert.deepEqual(
    listed.messages.find((m) => m.id === sentMessage.id)?.attachments,
    [png],
    'fetched messages include attachments',
  );

  // Link validation: already attached, someone else's, missing, wrong shape.
  for (const [body, error] of [
    [{ text: 'again', attachmentIds: [png.id] }, 'invalid_attachment'],
    [{ text: 'steal', attachmentIds: [botTxt.id] }, 'invalid_attachment'],
    [{ text: 'ghost', attachmentIds: ['att_missing'] }, 'invalid_attachment'],
    [{ text: 'shape', attachmentIds: 'nope' }, 'invalid_payload'],
  ] as const) {
    const rejected = await postMessage(ownerToken, body);
    assert.equal(rejected.status, 400, JSON.stringify(body));
    assert.equal((rejected.json as { error: string }).error, error);
  }

  // --- Download: bytes, disposition, range, gates -------------------------------
  const download = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'image/png');
  assert.match(
    download.headers.get('content-disposition') ?? '',
    /^inline; filename="_.png"; filename\*=UTF-8''%E7%8C%AB\.png$/,
  );
  assert.equal(Buffer.from(await download.arrayBuffer()).equals(PNG), true);

  const ranged = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${ownerToken}`, range: 'bytes=2-5' },
  });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), `bytes 2-5/${PNG.length}`);
  assert.equal(Buffer.from(await ranged.arrayBuffer()).equals(PNG.subarray(2, 6)), true);

  const suffix = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${ownerToken}`, range: 'bytes=-4' },
  });
  assert.equal(suffix.status, 206);
  assert.equal(
    Buffer.from(await suffix.arrayBuffer()).equals(PNG.subarray(PNG.length - 4)),
    true,
  );

  const unsatisfiable = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${ownerToken}`, range: `bytes=${PNG.length + 10}-` },
  });
  assert.equal(unsatisfiable.status, 416);

  // A bot member downloads the same bytes with its Bearer token
  // (Minutes Reader reading Watcher's screenshots); a bot outside
  // the room is refused like a human non-member.
  const botDownload = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${botToken}` },
  });
  assert.equal(botDownload.status, 200, 'bot member can download');
  assert.equal(botDownload.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await botDownload.arrayBuffer()).equals(PNG), true);

  for (const [token, status] of [
    [outsiderToken, 403],
    [strangerBotToken, 403],
    [undefined, 401],
  ] as const) {
    const res = await fetch(`${base}/api/attachments/${png.id}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal(res.status, status, `download gate ${status}`);
  }
  const missing = await fetch(`${base}/api/attachments/att_missing`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(missing.status, 404);

  // --- Bot WS message linking (empty text + attachment) -------------------------
  botWs = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`);
  const inbox: Array<{ type: string; payload: never }> = [];
  const waiters: Array<() => void> = [];
  botWs.on('message', (data) => {
    inbox.push(JSON.parse(String(data)) as never);
    for (const wake of waiters.splice(0)) wake();
  });
  await once(botWs, 'open');
  const send = (type: string, payload: unknown) =>
    botWs!.send(
      JSON.stringify({ id: randomUUID(), type, timestamp: new Date().toISOString(), payload }),
    );
  async function waitFor(type: string, match: (payload: never) => boolean = () => true) {
    for (;;) {
      const found = inbox.find((env) => env.type === type && match(env.payload));
      if (found) return found.payload;
      await new Promise<void>((resolve) => waiters.push(resolve));
    }
  }
  send('bot.connect', { token: botToken });
  await waitFor('bot.connected');
  send('room.join', { roomId: room.id, historyLimit: 10 });
  const joined = (await waitFor('room.joined')) as {
    history: Array<{ id: string; attachments: AttachmentRefJson[] }>;
  };
  assert.deepEqual(
    joined.history.find((m) => m.id === sentMessage.id)?.attachments,
    [png],
    'room.joined history includes attachments',
  );

  send('message.send', { roomId: room.id, text: '', attachmentIds: [mp4.id] });
  const botMessage = (await waitFor(
    'message.new',
    (payload) =>
      (payload as { message: { sender: { id: string } } }).message.sender.id === bot.id,
  )) as { message: { id: string; text: string; attachments: AttachmentRefJson[] } };
  assert.equal(botMessage.message.text, '');
  assert.deepEqual(botMessage.message.attachments, [mp4]);

  // Bot cannot attach a file the human uploaded (uploader mismatch).
  const humanOnly = (
    await upload(ownerToken, { filename: 'mine.txt', mimeType: 'text/plain', body: Buffer.from('m') })
  ).json.attachment!;
  send('message.send', { roomId: room.id, text: 'steal', attachmentIds: [humanOnly.id] });
  const wsError = (await waitFor('error')) as { code: string; message: string };
  assert.equal(wsError.code, 'invalid_payload');
  assert.match(wsError.message, /uploaded by someone else/);

  // --- Delete message cascade ---------------------------------------------------
  const pngFile = storedFile(png.id);
  const deleted = await fetch(`${base}/api/rooms/${room.id}/messages/${sentMessage.id}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(deleted.status, 200);
  assert.equal(getAttachmentById(png.id), undefined, 'attachment row deleted with message');
  assert.equal(existsSync(pngFile), false, 'attachment file deleted with message');
  const goneDownload = await fetch(`${base}/api/attachments/${png.id}`, {
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(goneDownload.status, 404);

  // --- Clear room cascade (unattached uploads survive) ---------------------------
  const clearUpload = (
    await upload(ownerToken, { filename: 'clear.txt', mimeType: 'text/plain', body: Buffer.from('c') })
  ).json.attachment!;
  const clearFile = storedFile(clearUpload.id);
  assert.equal(
    (await postMessage(ownerToken, { text: 'to clear', attachmentIds: [clearUpload.id] })).status,
    201,
  );
  const pendingUpload = (
    await upload(ownerToken, { filename: 'pending.txt', mimeType: 'text/plain', body: Buffer.from('p') })
  ).json.attachment!;
  const pendingFile = storedFile(pendingUpload.id);

  const cleared = await fetch(`${base}/api/rooms/${room.id}/messages`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(cleared.status, 200);
  assert.equal(getAttachmentById(clearUpload.id), undefined);
  assert.equal(existsSync(clearFile), false);
  assert.ok(getAttachmentById(pendingUpload.id), 'unattached upload survives clear');
  assert.equal(existsSync(pendingFile), true);
  // Bot's linked mp4 went with the clear too.
  assert.equal(getAttachmentById(mp4.id), undefined);

  // --- Orphan sweep ---------------------------------------------------------------
  // Linked row whose file vanished.
  const orphanUpload = (
    await upload(ownerToken, { filename: 'orphan.txt', mimeType: 'text/plain', body: Buffer.from('o') })
  ).json.attachment!;
  const orphanSent = await postMessage(ownerToken, {
    text: 'orphan',
    attachmentIds: [orphanUpload.id],
  });
  assert.equal(orphanSent.status, 201);
  rmSync(storedFile(orphanUpload.id));
  // File with no row.
  const strayFile = path.join(attachmentsOverride, 'stray-no-row');
  writeFileSync(strayFile, 'stray');

  const swept = sweepOrphanAttachments();
  assert.ok(swept.removedRows >= 2, `sweep rows ${swept.removedRows}`);
  assert.ok(swept.removedFiles >= 2, `sweep files ${swept.removedFiles}`);
  assert.equal(getAttachmentById(pendingUpload.id), undefined, 'never-sent upload swept');
  assert.equal(existsSync(pendingFile), false);
  assert.equal(getAttachmentById(humanOnly.id), undefined, 'never-sent upload swept');
  assert.equal(getAttachmentById(botTxt.id), undefined, 'never-sent bot upload swept');
  assert.equal(getAttachmentById(orphanUpload.id), undefined, 'file-less row swept');
  assert.equal(existsSync(strayFile), false, 'row-less file swept');
  const afterSweep = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM attachments`)
    .get() as { n: number };
  assert.equal(Number(afterSweep.n), 0);

  // --- Retired local-image route ---------------------------------------------------
  const localImage = await fetch(
    `${base}/api/local-images?path=${encodeURIComponent('/tmp/cat.png')}`,
    { headers: { authorization: `Bearer ${ownerToken}` } },
  );
  assert.equal(localImage.status, 404);
} finally {
  botWs?.close();
  wss.close();
  server.close();
  await once(server, 'close').catch(() => {});
  closeDb();
  rmSync(dir, { recursive: true, force: true });
}

console.log('test-attachments: ok');
