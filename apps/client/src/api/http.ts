import type {
  ActorRef,
  FlowGraph,
  MessageMention,
  RoomAutoActPolicy,
  RoomMessage,
} from '@chatao/protocol';
import { apiUrl } from '../config';
import type {
  AttachmentRef,
  AuthResponse,
  BotListItem,
  CreateBotResponse,
  CreateTokenResponse,
  Flow,
  PublicBotToken,
  PublicUser,
  Room,
  RoomVisibility,
} from './types';

const TOKEN_KEY = 'chatao_session_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/** URL serving an attachment's bytes (`GET /api/attachments/:id`, session auth). */
export function attachmentUrl(attachmentId: string): string {
  return apiUrl(`/api/attachments/${encodeURIComponent(attachmentId)}`);
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getStoredToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(apiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let code = 'error';
    let message = res.statusText || 'Request failed';
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body.error) code = body.error;
      if (body.message) message = body.message;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  register(input: {
    username: string;
    password: string;
    displayName?: string;
  }): Promise<AuthResponse> {
    return request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  login(input: { username: string; password: string }): Promise<AuthResponse> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return request('/api/auth/logout', { method: 'POST' });
  },

  me(): Promise<{ user: PublicUser }> {
    return request('/api/auth/me');
  },

  updateMe(input: {
    displayName?: string;
    avatarUrl?: string | null;
    currentPassword?: string;
    newPassword?: string;
  }): Promise<{ user: PublicUser }> {
    return request('/api/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  listRooms(): Promise<{ rooms: Room[] }> {
    return request('/api/rooms');
  },

  createRoom(
    name: string,
    opts?: { visibility?: RoomVisibility },
  ): Promise<{ room: Room }> {
    return request('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({
        name,
        ...(opts?.visibility ? { visibility: opts.visibility } : {}),
      }),
    });
  },

  renameRoom(roomId: string, name: string): Promise<{ room: Room }> {
    return this.updateRoom(roomId, { name });
  },

  updateRoom(
    roomId: string,
    input: {
      name?: string;
      visibility?: RoomVisibility;
      autoActPolicy?: RoomAutoActPolicy;
      flowId?: string | null;
    },
  ): Promise<{ room: Room }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteRoom(roomId: string): Promise<{ ok: boolean; roomId: string }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    });
  },

  getRoom(roomId: string): Promise<{ room: Room; members: ActorRef[] }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`);
  },

  joinRoom(roomId: string): Promise<{ member: unknown; members: unknown }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  listMessages(
    roomId: string,
    opts?: { limit?: number; before?: string },
  ): Promise<{ messages: RoomMessage[] }> {
    const q = new URLSearchParams();
    if (opts?.limit) q.set('limit', String(opts.limit));
    if (opts?.before) q.set('before', opts.before);
    const qs = q.toString();
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/messages${qs ? `?${qs}` : ''}`,
    );
  },

  /** Permanently clear durable messages for a room (owner or admin). */
  clearRoomMessages(
    roomId: string,
  ): Promise<{ ok: boolean; roomId: string; deleted: number }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: 'DELETE',
    });
  },

  /** Clear my follow-up (active interlocutor) bot in a room. */
  clearActiveBot(roomId: string): Promise<{ ok: boolean; roomId: string }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/active-bot`, {
      method: 'DELETE',
    });
  },

  /** Delete one durable message. */
  deleteMessage(
    roomId: string,
    messageId: string,
  ): Promise<{ ok: boolean; roomId: string; messageIds: string[]; deleted: number }> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' },
    );
  },

  /** Delete one message and every earlier message in the room. Later messages stay. */
  deleteMessageAndEarlier(
    roomId: string,
    messageId: string,
  ): Promise<{ ok: boolean; roomId: string; messageIds: string[]; deleted: number }> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/earlier`,
      { method: 'DELETE' },
    );
  },

  sendMessage(
    roomId: string,
    input: {
      text: string;
      mentions?: MessageMention[];
      /** Ids of attachments already uploaded to this room. */
      attachmentIds?: string[];
      clientMessageId?: string;
      correlationId?: string;
      replyToMessageId?: string;
    },
  ): Promise<{ message: RoomMessage; replayed?: boolean }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  /**
   * Upload one file to a room as a raw binary body. The file's mime type is
   * the Content-Type; its name rides in `X-Filename` (percent-encoded).
   * Human auth (bearer token + session cookie) is added by `request`.
   */
  uploadAttachment(
    roomId: string,
    file: File,
  ): Promise<{ attachment: AttachmentRef }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/attachments`, {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
      body: file,
    });
  },

  listFlows(): Promise<{ flows: Flow[] }> {
    return request('/api/flows');
  },

  createFlow(input: { name: string; graph?: FlowGraph }): Promise<{ flow: Flow }> {
    return request('/api/flows', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateFlow(
    flowId: string,
    input: { name?: string; graph?: FlowGraph },
  ): Promise<{ flow: Flow }> {
    return request(`/api/flows/${encodeURIComponent(flowId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteFlow(flowId: string): Promise<{ ok: boolean; flowId: string }> {
    return request(`/api/flows/${encodeURIComponent(flowId)}`, {
      method: 'DELETE',
    });
  },

  listBots(opts?: { mine?: boolean }): Promise<{ bots: BotListItem[] }> {
    const qs = opts?.mine ? '?mine=1' : '';
    return request(`/api/bots${qs}`);
  },

  createBot(input: {
    name: string;
    description: string;
    capabilities: string[];
    autoAct?: 'mention' | 'always';
    model?: string;
    avatarUrl?: string;
    tokenLabel?: string;
  }): Promise<CreateBotResponse> {
    return request('/api/bots', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getBot(botId: string): Promise<{
    bot: BotListItem;
    capabilities: string[];
    description: string | null;
    createdAt: string;
    createdBy: string | null;
    online: boolean;
    rooms: Array<{ id: string; name: string }>;
  }> {
    return request(`/api/bots/${encodeURIComponent(botId)}`);
  },

  renameBot(
    botId: string,
    input: {
      name?: string;
      displayName?: string;
      description?: string;
      capabilities?: string[];
      autoAct?: 'mention' | 'always';
      /** Configured model; empty/null clears to default. */
      model?: string | null;
    },
  ): Promise<{
    bot: ActorRef & { kind: 'bot'; createdBy?: string | null; createdAt?: string };
    capabilities: string[];
    description: string | null;
    autoAct?: 'mention' | 'always';
    createdAt?: string;
    createdBy?: string | null;
  }> {
    return request(`/api/bots/${encodeURIComponent(botId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteBot(botId: string): Promise<{ ok: boolean; botId: string }> {
    return request(`/api/bots/${encodeURIComponent(botId)}`, {
      method: 'DELETE',
    });
  },

  listBotTokens(
    botId: string,
    opts?: { includeRevoked?: boolean },
  ): Promise<{ tokens: PublicBotToken[] }> {
    const qs = opts?.includeRevoked ? '?includeRevoked=1' : '';
    return request(`/api/bots/${encodeURIComponent(botId)}/tokens${qs}`);
  },

  createBotToken(
    botId: string,
    input?: { label?: string },
  ): Promise<CreateTokenResponse> {
    return request(`/api/bots/${encodeURIComponent(botId)}/tokens`, {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    });
  },

  revokeBotToken(
    botId: string,
    tokenId: string,
  ): Promise<{ token: PublicBotToken }> {
    return request(
      `/api/bots/${encodeURIComponent(botId)}/tokens/${encodeURIComponent(tokenId)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    );
  },

  removeRoomMember(
    roomId: string,
    actorId: string,
  ): Promise<{ ok: boolean; roomId: string; members: ActorRef[] }> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(actorId)}`,
      { method: 'DELETE' },
    );
  },

  listExportFolders(): Promise<{ root: string; folders: string[] }> {
    return request('/api/export/folders');
  },

  exportTimeline(input: {
    folder: string;
    filename: string;
    content: string;
  }): Promise<{ ok: boolean; path: string; folder: string; filename: string }> {
    return request('/api/export/timeline', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  inviteBotToRoom(
    roomId: string,
    botId: string,
  ): Promise<{
    member: unknown;
    bot: ActorRef & { kind: 'bot' };
    members: ActorRef[];
    note?: string;
  }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/bots`, {
      method: 'POST',
      body: JSON.stringify({ botId }),
    });
  },
};
