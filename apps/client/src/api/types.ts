import type {
  ActorRef,
  FlowEdge,
  FlowGraph,
  FlowNode,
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
   * Chain, Collect, and Check are seeded with their flows; other rooms start with none.
   */
  flowId?: string | null;
  /** Auto-export completed segments as Markdown. Defaults to off when omitted. */
  autoExport?: boolean;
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
  createdAt?: string;
  createdBy?: string | null;
  /** Live socket connected (bot process running). */
  online?: boolean;
  /** Rooms the bot is a member of. */
  rooms?: Array<{ id: string; name: string }>;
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
  /** Every flow is a graph of nodes and edges. */
  graph: FlowGraph;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type { ActorRef, FlowEdge, FlowGraph, FlowNode, MessageMention, RoomMessage };
