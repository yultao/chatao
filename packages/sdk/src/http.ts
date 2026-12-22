/**
 * Thin HTTP helpers for bot provisioning and BotSession.
 * Auth for bot endpoints: Authorization: Bearer chtb_…
 */

export class ChataoHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ChataoHttpError';
  }
}

export interface PublicBotToken {
  id: string;
  botId: string;
  tokenPrefix: string;
  label: string | null;
  createdAt: string;
  revokedAt: string | null;
  active: boolean;
}

export interface CreatedBotResponse {
  bot: { id: string; kind: 'bot'; displayName?: string; avatarUrl?: string };
  capabilities: string[];
  token: string;
  tokenMeta: PublicBotToken;
  warning?: string;
}

export interface BotSessionRecord {
  botId: string;
  roomId: string;
  threadId?: string;
  runtimeSessionId?: string;
  lastSeenMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

async function request<T>(
  baseUrl: string,
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const init: RequestInit = {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
  };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, init);
  const json = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    message?: string;
  };
  if (!res.ok) {
    throw new ChataoHttpError(
      res.status,
      json.error ?? 'error',
      json.message ?? res.statusText,
    );
  }
  return json;
}

/** User-session helpers (register/login a human to provision bots). */
export async function registerUser(
  httpUrl: string,
  input: { username: string; password: string; displayName?: string },
): Promise<{ sessionToken: string }> {
  const res = await request<{ sessionToken: string }>(httpUrl, '/api/auth/register', {
    method: 'POST',
    body: input,
  });
  return { sessionToken: res.sessionToken };
}

export async function loginUser(
  httpUrl: string,
  input: { username: string; password: string },
): Promise<{ sessionToken: string }> {
  const res = await request<{ sessionToken: string }>(httpUrl, '/api/auth/login', {
    method: 'POST',
    body: input,
  });
  return { sessionToken: res.sessionToken };
}

export async function createBot(
  httpUrl: string,
  sessionToken: string,
  input: {
    name: string;
    description: string;
    capabilities: string[];
    autoAct?: 'mention' | 'always';
    avatarUrl?: string;
    tokenLabel?: string;
  },
): Promise<CreatedBotResponse> {
  return request<CreatedBotResponse>(httpUrl, '/api/bots', {
    method: 'POST',
    token: sessionToken,
    body: input,
  });
}

export async function createRoom(
  httpUrl: string,
  sessionToken: string,
  name: string,
): Promise<{ room: { id: string; name: string } }> {
  return request(httpUrl, '/api/rooms', {
    method: 'POST',
    token: sessionToken,
    body: { name },
  });
}

export async function listBotTokens(
  httpUrl: string,
  sessionToken: string,
  botId: string,
  opts?: { includeRevoked?: boolean },
): Promise<{ tokens: PublicBotToken[] }> {
  const qs = opts?.includeRevoked ? '?includeRevoked=1' : '';
  return request(httpUrl, `/api/bots/${encodeURIComponent(botId)}/tokens${qs}`, {
    token: sessionToken,
  });
}

export async function createBotToken(
  httpUrl: string,
  sessionToken: string,
  botId: string,
  input?: { label?: string },
): Promise<{ token: string; tokenMeta: PublicBotToken }> {
  return request(httpUrl, `/api/bots/${encodeURIComponent(botId)}/tokens`, {
    method: 'POST',
    token: sessionToken,
    body: input ?? {},
  });
}

export async function revokeBotToken(
  httpUrl: string,
  sessionToken: string,
  botId: string,
  tokenId: string,
): Promise<{ token: PublicBotToken }> {
  return request(
    httpUrl,
    `/api/bots/${encodeURIComponent(botId)}/tokens/${encodeURIComponent(tokenId)}/revoke`,
    { method: 'POST', token: sessionToken, body: {} },
  );
}

export interface BotRoomMembership {
  id: string;
  name: string;
  joinedAt: string;
  /** Room reply override (`always` | `mention` | `decide`). */
  autoActPolicy?: 'always' | 'mention' | 'decide';
}

/** List durable room memberships for the authenticated bot. */
export async function listBotRooms(
  httpUrl: string,
  botToken: string,
): Promise<BotRoomMembership[]> {
  const res = await request<{ rooms: BotRoomMembership[] }>(httpUrl, '/api/bots/me/rooms', {
    token: botToken,
  });
  return res.rooms;
}

/** Derive HTTP origin from a WebSocket URL (`ws://host/ws` → `http://host`). */
export function httpUrlFromWsUrl(wsUrl: string): string {
  const u = new URL(wsUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  let path = u.pathname;
  if (path.endsWith('/ws')) path = path.slice(0, -3);
  if (path.endsWith('/')) path = path.slice(0, -1);
  return `${u.origin}${path}`;
}

/** Derive the bot WebSocket URL from an HTTP origin (`http://host` → `ws://host/ws`). */
export function wsUrlFromHttpUrl(httpUrl: string): string {
  const u = new URL(httpUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  let path = u.pathname;
  if (path.endsWith('/')) path = path.slice(0, -1);
  if (!path.endsWith('/ws')) path = `${path}/ws`;
  return `${u.origin}${path}`;
}

export async function getBotSession(
  httpUrl: string,
  botToken: string,
  roomId: string,
): Promise<BotSessionRecord | null> {
  try {
    const res = await request<{ session: BotSessionRecord }>(
      httpUrl,
      `/api/bots/me/sessions/${encodeURIComponent(roomId)}`,
      { token: botToken },
    );
    return res.session;
  } catch (err) {
    if (err instanceof ChataoHttpError && err.status === 404) return null;
    throw err;
  }
}

export async function upsertBotSession(
  httpUrl: string,
  botToken: string,
  roomId: string,
  patch: {
    threadId?: string | null;
    runtimeSessionId?: string | null;
    lastSeenMessageId?: string | null;
  },
): Promise<BotSessionRecord> {
  const res = await request<{ session: BotSessionRecord }>(
    httpUrl,
    `/api/bots/me/sessions/${encodeURIComponent(roomId)}`,
    { method: 'PUT', token: botToken, body: patch },
  );
  return res.session;
}
