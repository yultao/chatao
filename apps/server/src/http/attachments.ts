import fs from 'node:fs';
import type { Request, Response } from 'express';
import {
  attachmentFilePath,
  attachmentRowToRef,
  createAttachment,
  getAttachmentById,
} from '../repos/attachments.js';
import { getRoomById, isRoomMember } from '../repos/rooms.js';
import type { AuthedRequest } from './middleware.js';

/**
 * Attachment upload/download.
 *
 * Upload: `POST /api/rooms/:roomId/attachments` — raw binary body,
 * `Content-Type` is the file's mime type, `X-Filename` the
 * percent-encoded filename. Human session or bot Bearer token; room
 * membership required either way. 100 MB cap, empty body rejected.
 * Returns 201 `{ attachment: AttachmentRef }`; the file is unattached
 * until a message send names its id.
 *
 * Download: `GET /api/attachments/:id` — human session or bot Bearer
 * token (requireUserOrBot) plus membership in the attachment's room.
 * Serves bytes inline with single-range support so <video> can seek.
 */

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024;

const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** Mime type from the upload Content-Type, parameters stripped; junk becomes octet-stream. */
function parseMimeType(raw: string | undefined): string {
  const mime = (raw ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return MIME_PATTERN.test(mime) ? mime : 'application/octet-stream';
}

/** Display filename from the percent-encoded X-Filename header. Never used as a path. */
function parseFilename(raw: string | string[] | undefined): string {
  let name = typeof raw === 'string' ? raw : '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not percent-encoded after all; keep the raw value.
  }
  name = name
    .replace(/[\\/\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, 255);
  return name || 'file';
}

export function uploadAttachmentHandler(req: AuthedRequest, res: Response): void {
  const roomId = req.params.roomId ?? '';
  const room = getRoomById(roomId);
  if (!room) {
    res.status(404).json({ error: 'not_found', message: 'Room not found' });
    return;
  }
  const uploaderId = req.user?.id ?? req.bot?.id;
  if (!uploaderId || !isRoomMember(roomId, uploaderId)) {
    res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
    return;
  }

  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_ATTACHMENT_BYTES) {
    res.status(413).json({ error: 'too_large', message: 'Attachment is too large (max 100 MB)' });
    req.resume(); // Drain and discard so the 413 reaches the client.
    return;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  let settled = false;
  req.on('data', (chunk: Buffer) => {
    if (settled) return;
    total += chunk.length;
    if (total > MAX_ATTACHMENT_BYTES) {
      settled = true;
      chunks.length = 0;
      res
        .status(413)
        .json({ error: 'too_large', message: 'Attachment is too large (max 100 MB)' });
      // Keep consuming (and discarding) so the client can finish sending
      // and read the 413 instead of a reset socket.
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (settled) return;
    settled = true;
    const bytes = Buffer.concat(chunks, total);
    if (!bytes.length) {
      res.status(400).json({ error: 'invalid_payload', message: 'Attachment body is empty' });
      return;
    }
    try {
      const attachment = createAttachment({
        roomId,
        uploaderId,
        filename: parseFilename(req.headers['x-filename']),
        mimeType: parseMimeType(req.headers['content-type']),
        bytes,
      });
      res.status(201).json({ attachment });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'internal', message: 'Failed to store attachment' });
    }
  });
  req.on('error', () => {
    if (settled) return;
    settled = true;
    if (!res.headersSent) {
      res.status(400).json({ error: 'invalid_payload', message: 'Upload failed' });
    }
  });
}

export function downloadAttachmentHandler(req: AuthedRequest, res: Response): void {
  const found = getAttachmentById(req.params.id ?? '');
  if (!found) {
    res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    return;
  }
  const actorId = req.user?.id ?? req.bot?.id;
  if (!actorId || !isRoomMember(found.room_id, actorId)) {
    res.status(403).json({ error: 'forbidden', message: 'Not a room member' });
    return;
  }
  const filePath = attachmentFilePath(found.storage_name);
  let size: number;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) throw new Error('not a file');
    size = stat.size;
  } catch {
    res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    return;
  }
  sendFileWithRange(req, res, {
    filePath,
    size,
    contentType: found.mime_type,
    filename: attachmentRowToRef(found).filename,
  });
}

/**
 * Serve a file inline with single-range support (moved from the retired
 * local-image route, now streaming instead of buffering). The CSP +
 * nosniff pair keeps an uploaded HTML/SVG file from executing in the
 * server's origin when navigated to directly.
 */
function sendFileWithRange(
  req: Request,
  res: Response,
  file: { filePath: string; size: number; contentType: string; filename: string },
): void {
  const asciiName = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  res.setHeader('Content-Type', file.contentType);
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Accept-Ranges', 'bytes');

  const total = file.size;
  let start = 0;
  let end = total - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    end = range[1] && range[2] ? Number(range[2]) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.setHeader('Content-Range', `bytes */${total}`);
      res.status(416).end();
      return;
    }
    end = Math.min(end, total - 1);
    start = Math.max(0, start);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  }
  res.setHeader('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file.filePath, { start, end });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).json({ error: 'not_found', message: 'Attachment not found' });
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}
