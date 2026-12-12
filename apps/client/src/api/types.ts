import type { ActorRef, MessageMention, RoomAutoActPolicy, RoomMessage } from '@chatao/protocol';

/** App role — admin sees all rooms; user sees public + own private. */
export type UserRole = 'admin' | 'user';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: UserRole;
  createdAt: string;
}

/** Room access mode. */
export type RoomVisibility = 'public' | 'private';

export interface Room {
  id: string;
  name: string;
  /** Present on server rows; defaults to public when omitted. */
  visibility?: RoomVisibility;
  /**
   * Room reply override. `always` forces every bot to always reply.
   * `mention` forces mention-only. `decide` leaves each bot's own setting.
   */
  autoActPolicy?: RoomAutoActPolicy;
  /**
   * Ordered bot ids for handoff. Empty or omitted means no sequence:
   * model mentions stand. Chain is seeded; other rooms start empty.
   */
  botSequence?: string[];
  created_by: string;
  created_at: string;
}

export interface AuthResponse {
  user: PublicUser;
  sessionToken: string;
}

export interface BotListItem extends ActorRef {
  kind: 'bot';
  capabilities?: string[];
  role?: string;
  createdAt?: string;
  createdBy?: string | null;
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

export interface CreateBotResponse {
  bot: ActorRef & { kind: 'bot' };
  capabilities: string[];
  token: string;
  tokenMeta: PublicBotToken;
  warning: string;
}

export interface CreateTokenResponse {
  token: string;
  tokenMeta: PublicBotToken;
  warning: string;
}

export type { ActorRef, MessageMention, RoomMessage };
