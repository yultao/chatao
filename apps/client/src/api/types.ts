import type {
  ActorRef,
  FlowGraph,
  MessageMention,
  RoomAutoActPolicy,
  RoomMessage,
} from '@chatao/protocol';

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
   * A room with `flowId` set is mention only.
   */
  autoActPolicy?: RoomAutoActPolicy;
  /**
   * Assigned flow. Null or omitted means no flow: model mentions stand.
   * Chain is seeded with the Chain flow; other rooms start with none.
   */
  flowId?: string | null;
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

export interface Flow {
  id: string;
  name: string;
  /** `chain` and `collect` rewrite mentions in code. `graph` uses `graph`. */
  impl: 'chain' | 'graph' | 'collect';
  graph: FlowGraph;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type { ActorRef, FlowGraph, MessageMention, RoomMessage };
