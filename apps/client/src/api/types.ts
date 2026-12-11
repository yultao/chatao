import type {
  ActorRef,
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
  created_by: string;
  created_at: string;
  /** Room auto-act overlay (`default`/`bots_decide` | `mention_only` | `open`). */
  autoActPolicy?: RoomAutoActPolicy;
  /** When true (default), mention-mode bots may continue without re-@. */
  autoActContinuity?: boolean;
}

export type { RoomAutoActPolicy };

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
