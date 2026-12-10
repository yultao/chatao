/**
 * HTTP client for durable BotSession records on the Chatao server.
 *
 * Shape: { botId, roomId, threadId?, runtimeSessionId?, lastSeenMessageId? }
 * Keyed by botId + roomId. Auth: bot Bearer token (chtb_…).
 *
 * Room Message history stays in /messages; this store is the product session
 * surface for runtime resume (lastSeen / runtimeSessionId / threadId).
 */
export interface BotSessionRecord {
  botId: string;
  roomId: string;
  threadId?: string;
  runtimeSessionId?: string;
  lastSeenMessageId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BotSessionPatch {
  threadId?: string | null;
  runtimeSessionId?: string | null;
  lastSeenMessageId?: string | null;
}

export class BotSessionStore {
  constructor(
    private readonly httpUrl: string,
    private readonly botToken: string,
  ) {}

  async get(roomId: string): Promise<BotSessionRecord | null> {
    const res = await fetch(`${this.httpUrl}/api/bots/me/sessions/${encodeURIComponent(roomId)}`, {
      headers: { authorization: `Bearer ${this.botToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GET bot session failed: ${res.status} ${body}`);
    }
    const json = (await res.json()) as { session: BotSessionRecord };
    return json.session;
  }

  async list(): Promise<BotSessionRecord[]> {
    const res = await fetch(`${this.httpUrl}/api/bots/me/sessions`, {
      headers: { authorization: `Bearer ${this.botToken}` },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LIST bot sessions failed: ${res.status} ${body}`);
    }
    const json = (await res.json()) as { sessions: BotSessionRecord[] };
    return json.sessions;
  }

  async upsert(roomId: string, patch: BotSessionPatch): Promise<BotSessionRecord> {
    const res = await fetch(`${this.httpUrl}/api/bots/me/sessions/${encodeURIComponent(roomId)}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${this.botToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`PUT bot session failed: ${res.status} ${body}`);
    }
    const json = (await res.json()) as { session: BotSessionRecord };
    return json.session;
  }
}
