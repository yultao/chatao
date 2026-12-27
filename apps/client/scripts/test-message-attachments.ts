/**
 * Message attachment rendering: image inline, video with controls, other
 * files as a download link with name and size. Bytes come from
 * `GET /api/attachments/:id`.
 * Run: npm run test:message-attachments -w @chatao/client
 */
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MessageAttachments,
  formatAttachmentSize,
} from '../src/chat/MessageAttachments.tsx';
import type { AttachmentRef } from '../src/api/types.ts';

assert.equal(formatAttachmentSize(0), '0 B');
assert.equal(formatAttachmentSize(812), '812 B');
assert.equal(formatAttachmentSize(1024), '1.0 KB');
assert.equal(formatAttachmentSize(12_700), '12.4 KB');
assert.equal(formatAttachmentSize(3_250_000), '3.1 MB');
assert.equal(formatAttachmentSize(2_147_483_648), '2.0 GB');

const image: AttachmentRef = {
  id: 'att_img_1',
  filename: 'cat.png',
  mimeType: 'image/png',
  sizeBytes: 12_700,
  kind: 'image',
};
const video: AttachmentRef = {
  id: 'att_vid_1',
  filename: 'clip.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 3_250_000,
  kind: 'video',
};
const file: AttachmentRef = {
  id: 'att_file_1',
  filename: 'notes.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 812,
  kind: 'file',
};

const html = renderToStaticMarkup(
  createElement(MessageAttachments, { attachments: [image, video, file] }),
);

assert.match(html, /<img\b[^>]*src="\/api\/attachments\/att_img_1"/);
assert.match(html, /<img\b[^>]*alt="cat\.png"/);
assert.match(html, /<video\b[^>]*src="\/api\/attachments\/att_vid_1"/);
assert.match(html, /<video\b[^>]*controls/);
assert.match(html, /<a\b[^>]*href="\/api\/attachments\/att_file_1"/);
assert.match(html, /<a\b[^>]*download="notes\.pdf"/);
assert.match(html, /notes\.pdf/);
assert.match(html, /\(812 B\)/);

const empty = renderToStaticMarkup(createElement(MessageAttachments, { attachments: [] }));
assert.equal(empty, '');

console.log('test-message-attachments: ok');
