import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { AttachmentRef } from '@chatao/protocol';
import {
  attachReplyMedia,
  attachmentPromptContext,
  materializeTurnAttachments,
  mediaPathLine,
  mimeTypeFor,
} from './attachments.js';

describe('mediaPathLine', () => {
  it('accepts absolute media paths only', () => {
    assert.equal(mediaPathLine('/tmp/shot.PNG'), '/tmp/shot.PNG');
    assert.equal(mediaPathLine('  `/tmp/flow.webm`  '), '/tmp/flow.webm');
    assert.equal(mediaPathLine('/tmp/notes.txt'), undefined);
    assert.equal(mediaPathLine('relative/shot.png'), undefined);
    assert.equal(mediaPathLine('see /tmp/shot.png'), undefined);
    assert.equal(mimeTypeFor('a.MOV'), 'video/quicktime');
  });
});

describe('attachReplyMedia', () => {
  const existing = new Set(['/tmp/shot.png', '/tmp/flow.mp4', '/tmp/bad.jpg']);
  const uploaded: string[] = [];
  const upload = async (filePath: string): Promise<AttachmentRef> => {
    if (filePath.endsWith('bad.jpg')) throw new Error('server down');
    uploaded.push(filePath);
    const filename = path.basename(filePath);
    return { id: `att_${filename}`, filename, mimeType: mimeTypeFor(filename)!, sizeBytes: 1, kind: 'image' };
  };
  const base = { upload, isFile: async (p: string) => existing.has(p), log: () => {} };

  it('leaves plain text untouched', async () => {
    assert.equal(await attachReplyMedia({ ...base, text: 'done' }), 'done');
  });

  it('uploads + strips path lines, keeps missing/failed lines, dedupes', async () => {
    const reply = await attachReplyMedia({
      ...base,
      text: ['Verdict: pass.', '/tmp/shot.png', '/tmp/gone.png', '/tmp/flow.mp4', '/tmp/shot.png', '/tmp/bad.jpg'].join('\n'),
    });
    assert.deepEqual(reply, {
      text: ['Verdict: pass.', '/tmp/gone.png', '/tmp/bad.jpg'].join('\n'),
      attachmentIds: ['att_shot.png', 'att_flow.mp4'],
    });
    assert.deepEqual(uploaded, ['/tmp/shot.png', '/tmp/flow.mp4']);
  });
});

describe('materializeTurnAttachments', () => {
  it('downloads into workdir/attachments in filename order, failures reported', async () => {
    const workdir = mkdtempSync(path.join(tmpdir(), 'sdk-attachments-'));
    try {
      const ref = (id: string, filename: string): AttachmentRef => ({
        id, filename, mimeType: 'image/png', sizeBytes: 3, kind: 'image',
      });
      const materialized = await materializeTurnAttachments(
        [ref('att_b', 'b.png'), ref('att_a', 'a.png'), ref('att_d', 'd.png')],
        workdir,
        async (attachment) => {
          const id = typeof attachment === 'string' ? attachment : attachment.id;
          if (id === 'att_d') throw new Error('forbidden');
          return { data: new TextEncoder().encode(`bytes-${id}`) };
        },
      );
      assert.deepEqual(materialized.files.map((f) => path.basename(f.filePath)), ['a.png', 'b.png']);
      assert.equal(readFileSync(materialized.files[0]!.filePath, 'utf8'), 'bytes-att_a');
      assert.equal(materialized.failures.length, 1);
      assert.match(attachmentPromptContext(materialized), /a\.png/);
      assert.match(attachmentPromptContext(materialized), /d\.png: forbidden/);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });
});
