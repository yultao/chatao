import type { ActorRef, MessageMention, RoomMessage } from '@chatao/protocol';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string;
}

export interface Room {
  id: string;
  name: string;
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
  description?: string | null;
  createdAt?: string;
}

export type { ActorRef, MessageMention, RoomMessage };
