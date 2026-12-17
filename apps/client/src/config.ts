/**
 * Production API/WS bases for Static Site deploys (Render, etc.).
 * Leave unset in local Vite so `/api` and `/ws` use the dev proxy.
 *
 *   VITE_CHATAO_API_URL=https://chatao-server.onrender.com
 *   VITE_CHATAO_WS_URL=wss://chatao-server.onrender.com   (optional; derived from API URL)
 */

function trimTrailingSlash(url: string): string {
  return url.replace(/\/$/, '');
}

function readViteApiUrl(): string | undefined {
  const meta = import.meta as ImportMeta & { env?: { VITE_CHATAO_API_URL?: unknown } };
  const raw = meta.env?.VITE_CHATAO_API_URL;
  return typeof raw === 'string' ? raw : undefined;
}

/** HTTP origin for API calls, or empty string for same-origin / Vite proxy. */
export function apiBaseUrl(): string {
  const raw = readViteApiUrl();
  if (raw?.trim()) return trimTrailingSlash(raw.trim());
  return '';
}

/** Absolute or relative URL for an `/api/...` path. */
export function apiUrl(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${apiBaseUrl()}${p}`;
}

/**
 * WebSocket origin (no path), e.g. `wss://api.example.com` or current host.
 * Prefers `VITE_CHATAO_WS_URL`, else derives from `VITE_CHATAO_API_URL`, else page host.
 */
export function wsOrigin(): string {
  const raw = import.meta.env.VITE_CHATAO_WS_URL;
  if (typeof raw === 'string' && raw.trim()) {
    return trimTrailingSlash(raw.trim());
  }

  const api = apiBaseUrl();
  if (api) {
    const u = new URL(api);
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return u.origin;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}
