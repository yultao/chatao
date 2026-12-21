/** Remote image URL extensions. SVG stays remote-only; the file route does not serve it. */
const REMOTE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']);

/** Local files the authenticated route will open. */
const LOCAL_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif']);

/** Video extensions rendered with a player instead of an <img>. */
export const VIDEO_EXTS = new Set(['webm', 'mp4']);

const MAX_LOCAL_PATH = 4096;

export const LOCAL_IMAGE_API_PATH = '/api/local-images';

export type TimelineImage =
  | { kind: 'remote'; src: string; media: 'image' | 'video' }
  | { kind: 'local'; src: string; media: 'image' | 'video' };

function extensionOfPath(pathname: string): string | null {
  const base = pathname.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  if (!/^[a-z0-9]+$/.test(ext)) return null;
  return ext;
}

function pathSegments(value: string): string[] {
  return value.split(/[\\/]+/).filter((part) => part.length > 0);
}

function isDrivePath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value);
}

/** http(s) only. Rejects javascript:, data:, file:, protocol-relative, and embedded whitespace. */
export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u0020]/.test(trimmed)) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Bare-message remote image: http(s) and a path that looks like an image.
 * The extension comes from the URL path, so `?query` and `#hash` still match.
 */
export function isRemoteImageUrl(value: string): boolean {
  if (!isSafeHttpUrl(value)) return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  const ext = extensionOfPath(url.pathname);
  return ext != null && (REMOTE_IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext));
}

/**
 * Absolute filesystem path or `~/…` with a local image extension.
 * `..`, URL schemes, and SVG are not local images.
 */
export function isLocalImagePath(value: string): boolean {
  const text = value.trim();
  if (!text || text.length > MAX_LOCAL_PATH) return false;
  if (/[\u0000-\u001F]/.test(text)) return false;
  if (text.includes('?') || text.includes('#') || text.includes('%00')) return false;
  if (text.startsWith('//') || text.startsWith('\\\\')) return false;
  if (!isDrivePath(text) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return false;
  const tilde = text === '~' || text.startsWith('~/') || text.startsWith('~\\');
  const absolute = text.startsWith('/') || isDrivePath(text);
  if (!tilde && !absolute) return false;
  if (pathSegments(text).includes('..')) return false;
  const ext = extensionOfPath(text);
  return ext != null && (LOCAL_IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext));
}

export function localImageRoute(filePath: string): string {
  return `${LOCAL_IMAGE_API_PATH}?path=${encodeURIComponent(filePath.trim())}`;
}

function readRoutePath(route: string): string | null {
  const query = route.indexOf('?');
  if (query < 0) return null;
  return new URLSearchParams(route.slice(query + 1)).get('path');
}

function withLowerScheme(url: string): string {
  return url.trim().replace(/^https?:/i, (scheme) => scheme.toLowerCase());
}

/** One layer of quotes or backticks around a message that is otherwise one image token. */
const IMAGE_TOKEN_WRAPPERS = new Set(['"', "'", '`']);

/**
 * The message's only token, with matching quote or backtick layers removed.
 * Whitespace around each layer is ignored. A sentence is left intact.
 */
function unwrapImageToken(text: string): string {
  let value = text.trim();
  while (value.length >= 2) {
    const open = value[0];
    const close = value[value.length - 1];
    if (open !== close || !IMAGE_TOKEN_WRAPPERS.has(open)) break;
    const inner = value.slice(1, -1).trim();
    if (!inner) return '';
    value = inner;
  }
  return value;
}

function mediaOfPath(pathname: string): 'image' | 'video' {
  const ext = extensionOfPath(pathname);
  return ext != null && VIDEO_EXTS.has(ext) ? 'video' : 'image';
}

function timelineImage(token: string): TimelineImage | null {
  if (isRemoteImageUrl(token)) {
    let media: 'image' | 'video' = 'image';
    try {
      media = mediaOfPath(new URL(token.trim()).pathname);
    } catch {
      /* keep image */
    }
    return { kind: 'remote', src: withLowerScheme(token), media };
  }
  if (isLocalImagePath(token)) {
    return { kind: 'local', src: localImageRoute(token), media: mediaOfPath(token.trim()) };
  }
  return null;
}

/** Whether an img src (remote URL, local path, or file route) is a video. */
export function mediaKindOfSrc(src: string): 'image' | 'video' {
  const trimmed = src.trim();
  if (trimmed.startsWith(`${LOCAL_IMAGE_API_PATH}?`)) {
    const filePath = readRoutePath(trimmed);
    return filePath ? mediaOfPath(filePath) : 'image';
  }
  if (isSafeHttpUrl(trimmed)) {
    try {
      return mediaOfPath(new URL(trimmed).pathname);
    } catch {
      return 'image';
    }
  }
  return mediaOfPath(trimmed);
}

/** Quotes or backticks around one image token, or the token itself. */
function imageToken(text: string): TimelineImage | null {
  const token = unwrapImageToken(text);
  if (!token) return null;
  return timelineImage(token);
}

/**
 * A message whose text is one remote image URL or one local image path.
 * A query string does not block a remote image. The same token still counts
 * when quotes or backticks are the only thing around it.
 * A sentence is not a single token; `splitMessageImages` finds the picture
 * inside it. Markdown image syntax is handled separately.
 * This does not change the stored message string.
 */
export function bareMessageImage(text: string): TimelineImage | null {
  return imageToken(text);
}

export type MessageImagePart =
  | { kind: 'text'; value: string }
  | { kind: 'image'; image: TimelineImage };

const TRAILING_SENTENCE = /[.,;:!?]+$/;
const TRAILING_ONE = /[.,;:!?)\]}>*_。，、；：！？）】》」』]/;

function isTokenBoundary(text: string, index: number): boolean {
  if (index <= 0) return true;
  return !/[A-Za-z0-9%_/.:\\-]/.test(text[index - 1] ?? '');
}

function isTokenStop(char: string): boolean {
  return /[\s<>"'`]/.test(char);
}

function acceptTrimmed(
  text: string,
  index: number,
  end: number,
  accept: (value: string) => TimelineImage | null,
): { end: number; image: TimelineImage } | null {
  let cursor = end;
  while (cursor > index) {
    const candidate = text.slice(index, cursor);
    const image = accept(candidate);
    if (image) {
      const softened = candidate.replace(TRAILING_SENTENCE, '');
      if (softened !== candidate) {
        const softer = accept(softened);
        if (softer) return { end: index + softened.length, image: softer };
      }
      return { end: cursor, image };
    }
    if (!TRAILING_ONE.test(text[cursor - 1] ?? '')) break;
    cursor -= 1;
  }
  return null;
}

/** A quote or backtick span whose unwrapped text is one image token. */
function matchWrapped(
  text: string,
  index: number,
): { end: number; image: TimelineImage } | null {
  const open = text[index];
  if (!open || !IMAGE_TOKEN_WRAPPERS.has(open)) return null;
  const close = text.indexOf(open, index + 1);
  if (close <= index) return null;
  const image = imageToken(text.slice(index, close + 1));
  if (!image) return null;
  return { end: close + 1, image };
}

function matchRemote(
  text: string,
  index: number,
): { end: number; image: TimelineImage } | null {
  if (!isTokenBoundary(text, index)) return null;
  if (!/^https?:\/\//i.test(text.slice(index, index + 8))) return null;
  let end = index;
  while (end < text.length && !isTokenStop(text[end] ?? '')) end += 1;
  return acceptTrimmed(text, index, end, timelineImage);
}

function matchLocal(
  text: string,
  index: number,
): { end: number; image: TimelineImage } | null {
  if (!isTokenBoundary(text, index)) return null;
  const rest = text.slice(index, index + 3);
  const starts =
    rest.startsWith('~/') ||
    rest.startsWith('~\\') ||
    rest.startsWith('/') ||
    rest.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(rest);
  if (!starts) return null;
  let end = index + 1;
  while (end < text.length && !isTokenStop(text[end] ?? '')) end += 1;
  return acceptTrimmed(text, index, end, (value) =>
    isLocalImagePath(value)
      ? { kind: 'local', src: localImageRoute(value), media: mediaOfPath(value.trim()) }
      : null,
  );
}

/**
 * A whole line that is one local image path. Screenshot filenames
 * contain spaces ("Screenshot 2026-12-21 at 10.00.00 AM.png"), which
 * token scanning stops at; a bare-path message renders via
 * bareMessageImage, but the same path on its own line inside a
 * longer message (Watcher transcript header) must render too.
 */
function matchLocalLine(
  text: string,
  index: number,
): { end: number; image: TimelineImage } | null {
  if (index > 0 && text[index - 1] !== '\n') return null;
  const lineEnd = text.indexOf('\n', index);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const line = text.slice(index, end).trim();
  if (!isLocalImagePath(line)) return null;
  return {
    end,
    image: { kind: 'local', src: localImageRoute(line), media: mediaOfPath(line) },
  };
}

function matchImageAt(
  text: string,
  index: number,
): { end: number; image: TimelineImage } | null {
  return (
    matchLocalLine(text, index) ??
    matchWrapped(text, index) ??
    matchRemote(text, index) ??
    matchLocal(text, index)
  );
}

/**
 * Split a prose fragment into text and image tokens.
 * Each remote image URL and each local image path is its own part, including
 * one wrapped in quotes or backticks. Surrounding words stay text.
 * This does not change the stored message string.
 */
export function splitMessageImages(text: string): MessageImagePart[] {
  const parts: MessageImagePart[] = [];
  let cursor = 0;
  let index = 0;
  while (index < text.length) {
    const found = matchImageAt(text, index);
    if (!found || found.end <= index) {
      index += 1;
      continue;
    }
    if (index > cursor) parts.push({ kind: 'text', value: text.slice(cursor, index) });
    parts.push({ kind: 'image', image: found.image });
    cursor = found.end;
    index = found.end;
  }
  if (cursor < text.length) parts.push({ kind: 'text', value: text.slice(cursor) });
  if (!parts.length) parts.push({ kind: 'text', value: text });
  return parts;
}

/** Src to put on an `<img>` before sanitize. Null leaves the original for the sanitizer to drop. */
export function preparedImageSrc(src: string): string | null {
  const trimmed = src.trim();
  if (isLocalImagePath(trimmed)) return localImageRoute(trimmed);
  if (isSafeHttpUrl(trimmed)) return withLowerScheme(trimmed);
  return null;
}

/** Whether an `<img>` src may be shown. Markdown http(s) does not need an image extension. */
export function allowedImageKind(src: string): 'remote' | 'local' | null {
  const trimmed = src.trim();
  if (isSafeHttpUrl(trimmed)) return 'remote';
  if (trimmed.startsWith(`${LOCAL_IMAGE_API_PATH}?`)) {
    const filePath = readRoutePath(trimmed);
    if (filePath && isLocalImagePath(filePath)) return 'local';
    return null;
  }
  if (isLocalImagePath(trimmed)) return 'local';
  return null;
}
