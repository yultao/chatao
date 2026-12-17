/** Remote image URL extensions. SVG stays remote-only; the file route does not serve it. */
const REMOTE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']);

/** Local files the authenticated route will open. */
const LOCAL_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif']);

const MAX_LOCAL_PATH = 4096;

export const LOCAL_IMAGE_API_PATH = '/api/local-images';

export type TimelineImage =
  | { kind: 'remote'; src: string }
  | { kind: 'local'; src: string };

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

/** Bare-message remote image: http(s) and a path that looks like an image. */
export function isRemoteImageUrl(value: string): boolean {
  if (!isSafeHttpUrl(value)) return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  const ext = extensionOfPath(url.pathname);
  return ext != null && REMOTE_IMAGE_EXTS.has(ext);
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
  return ext != null && LOCAL_IMAGE_EXTS.has(ext);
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

/**
 * A message whose whole text is one remote image URL or one local image path.
 * Markdown image syntax is handled separately and is not rewritten here.
 */
export function bareMessageImage(text: string): TimelineImage | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (isRemoteImageUrl(trimmed)) return { kind: 'remote', src: withLowerScheme(trimmed) };
  if (isLocalImagePath(trimmed)) return { kind: 'local', src: localImageRoute(trimmed) };
  return null;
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
