/**
 * uploadAttachment / downloadAttachment wire shape.
 * Run: npm test -w @chatao/sdk
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ChataoHttpError, downloadAttachment, uploadAttachment } from './http.js';

describe('uploadAttachment', () => {
  it('POSTs raw bytes with bot token, mime type, and encoded filename', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({
          attachment: {
            id: 'att_1',
            filename: '猫.png',
            mimeType: 'image/png',
            sizeBytes: 3,
            kind: 'image',
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    try {
      const ref = await uploadAttachment('http://127.0.0.1:8787/', 'chtb_test', 'room 1', {
        filename: '猫.png',
        mimeType: 'image/png',
        data: new Uint8Array([1, 2, 3]),
      });
      assert.equal(ref.id, 'att_1');
      assert.equal(ref.kind, 'image');
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'http://127.0.0.1:8787/api/rooms/room%201/attachments');
    assert.equal(calls[0]!.init.method, 'POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    assert.equal(headers.authorization, 'Bearer chtb_test');
    assert.equal(headers['content-type'], 'image/png');
    assert.equal(headers['x-filename'], encodeURIComponent('猫.png'));
    assert.deepEqual([...(calls[0]!.init.body as Uint8Array)], [1, 2, 3]);
  });

  it('throws ChataoHttpError with the server error code', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'forbidden', message: 'Not a room member' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    try {
      await assert.rejects(
        uploadAttachment('http://127.0.0.1:8787', 'chtb_test', 'room_1', {
          filename: 'x.png',
          mimeType: 'image/png',
          data: new Blob(['x']),
        }),
        (err: unknown) =>
          err instanceof ChataoHttpError && err.status === 403 && err.code === 'forbidden',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('downloadAttachment', () => {
  it('GETs the bytes with the bot token and parses mime type + filename', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'content-disposition':
            `inline; filename="_.png"; filename*=UTF-8''${encodeURIComponent('猫.png')}`,
        },
      });
    }) as typeof fetch;
    try {
      const got = await downloadAttachment(
        'http://127.0.0.1:8787/',
        'chtb_test',
        'att 1',
      );
      assert.deepEqual([...got.data], [9, 8, 7]);
      assert.equal(got.mimeType, 'image/png');
      assert.equal(got.filename, '猫.png');
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'http://127.0.0.1:8787/api/attachments/att%201');
    const headers = calls[0]!.init.headers as Record<string, string>;
    assert.equal(headers.authorization, 'Bearer chtb_test');
  });

  it('throws ChataoHttpError with the server error code', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'forbidden', message: 'Not a room member' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    try {
      await assert.rejects(
        downloadAttachment('http://127.0.0.1:8787', 'chtb_test', 'att_1'),
        (err: unknown) =>
          err instanceof ChataoHttpError && err.status === 403 && err.code === 'forbidden',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
