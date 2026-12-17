import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';

/** Extensions this route will read. SVG is intentionally absent. */
const LOCAL_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif']);

const MAX_PATH = 4096;
const MAX_BYTES = 32 * 1024 * 1024;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type LocalImageFailure = {
  ok: false;
  status: number;
  error: string;
  message: string;
};

export type LocalImageFile = {
  ok: true;
  contentType: string;
  bytes: Buffer;
};

export type ResolvedLocalPath = {
  ok: true;
  filePath: string;
  extension: string;
};

function fail(status: number, error: string, message: string): LocalImageFailure {
  return { ok: false, status, error, message };
}

function segments(value: string): string[] {
  return value.split(/[\\/]+/).filter((part) => part.length > 0);
}

function isDrivePath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value);
}

function extensionName(filePath: string, win: boolean): string | null {
  const ext = (win ? path.win32.extname(filePath) : path.extname(filePath)).slice(1).toLowerCase();
  if (!ext || !/^[a-z0-9]+$/.test(ext)) return null;
  return ext;
}

/**
 * Turn a message path into an absolute filesystem path.
 * Rejects schemes, `..`, and anything that is not an allowed image extension.
 */
export function resolveLocalImagePath(input: string): ResolvedLocalPath | LocalImageFailure {
  if (typeof input !== 'string') return fail(400, 'invalid_path', 'Image path required');
  const text = input.trim();
  if (!text) return fail(400, 'invalid_path', 'Image path required');
  if (text.length > MAX_PATH) return fail(400, 'invalid_path', 'Image path is too long');
  if (text.includes('\0') || /[\u0000-\u001F]/.test(text)) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  if (text.includes('?') || text.includes('#') || text.includes('%00')) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  if (text.startsWith('//') || text.startsWith('\\\\')) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  if (!isDrivePath(text) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  if (segments(text).includes('..')) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }

  const drive = isDrivePath(text);
  const tilde = text === '~' || text.startsWith('~/') || text.startsWith('~\\');
  let filePath: string;
  if (tilde) {
    const rest = text.replace(/^~[/\\]?/, '');
    filePath = path.resolve(os.homedir(), rest);
  } else if (drive) {
    filePath = path.win32.normalize(text);
  } else if (path.isAbsolute(text)) {
    filePath = path.normalize(text);
  } else {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }

  if (segments(filePath).includes('..')) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  if (!drive && !path.isAbsolute(filePath)) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }

  const extension = extensionName(filePath, drive);
  if (!extension || !LOCAL_IMAGE_EXTS.has(extension)) {
    return fail(400, 'invalid_path', 'Image path is not allowed');
  }
  return { ok: true, filePath, extension };
}

function ascii(header: Buffer, start: number, end: number): string {
  if (header.length < end) return '';
  return header.toString('ascii', start, end);
}

function matchesExtension(extension: string, header: Buffer): string | null {
  switch (extension) {
    case 'png':
      return header.length >= PNG_SIG.length && header.subarray(0, PNG_SIG.length).equals(PNG_SIG)
        ? 'image/png'
        : null;
    case 'jpg':
    case 'jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff
        ? 'image/jpeg'
        : null;
    case 'gif': {
      const sig = ascii(header, 0, 6);
      return sig === 'GIF87a' || sig === 'GIF89a' ? 'image/gif' : null;
    }
    case 'webp':
      return ascii(header, 0, 4) === 'RIFF' && ascii(header, 8, 12) === 'WEBP' ? 'image/webp' : null;
    case 'avif': {
      if (ascii(header, 4, 8) !== 'ftyp') return null;
      const brands = header.subarray(8, Math.min(header.length, 64)).toString('latin1');
      return brands.includes('avif') || brands.includes('avis') ? 'image/avif' : null;
    }
    default:
      return null;
  }
}

function openFlags(): number {
  return fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
}

function readFd(fd: number, size: number): Buffer {
  const bytes = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const n = fs.readSync(fd, bytes, offset, size - offset, offset);
    if (n <= 0) break;
    offset += n;
  }
  if (offset !== size) {
    throw new Error('short read');
  }
  return bytes;
}

/** Read one regular image file. Does not follow a symlink as the final path. */
export function readLocalImage(input: string): LocalImageFile | LocalImageFailure {
  const resolved = resolveLocalImagePath(input);
  if (!resolved.ok) return resolved;

  let listed: fs.Stats;
  try {
    listed = fs.lstatSync(resolved.filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return fail(404, 'not_found', 'Image not found');
    return fail(400, 'not_image', 'Not a regular image file');
  }
  if (listed.isSymbolicLink() || !listed.isFile()) {
    return fail(400, 'not_image', 'Not a regular image file');
  }
  if (listed.size <= 0) return fail(400, 'not_image', 'Not a regular image file');
  if (listed.size > MAX_BYTES) return fail(413, 'too_large', 'Image is too large');

  let fd: number | null = null;
  try {
    fd = fs.openSync(resolved.filePath, openFlags());
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size !== listed.size || stat.size > MAX_BYTES) {
      return fail(400, 'not_image', 'Not a regular image file');
    }
    const bytes = readFd(fd, stat.size);
    const contentType = matchesExtension(resolved.extension, bytes.subarray(0, 64));
    if (!contentType) return fail(400, 'not_image', 'Not a regular image file');
    return { ok: true, contentType, bytes };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return fail(404, 'not_found', 'Image not found');
    if (code === 'ELOOP' || code === 'EPERM' || code === 'EACCES') {
      return fail(400, 'not_image', 'Not a regular image file');
    }
    return fail(400, 'not_image', 'Not a regular image file');
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

/** Authenticated GET /api/local-images?path= — bytes of one local image, never message text. */
export function localImageHandler(req: Request, res: Response): void {
  const raw = req.query.path;
  if (typeof raw !== 'string') {
    res.status(400).json({ error: 'invalid_path', message: 'Image path required' });
    return;
  }
  const image = readLocalImage(raw);
  if (!image.ok) {
    res.status(image.status).json({ error: image.error, message: image.message });
    return;
  }
  res.setHeader('Content-Type', image.contentType);
  res.setHeader('Content-Length', String(image.bytes.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', 'inline');
  res.end(image.bytes);
}
