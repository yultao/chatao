/** Who is speaking / present in a room. */
export type ActorKind = 'user' | 'bot' | 'system';

export interface ActorRef {
  id: string;
  kind: ActorKind;
  displayName?: string;
  avatarUrl?: string;
}

export type PresenceStatus = 'online' | 'offline' | 'away';

export interface PresenceState {
  actor: ActorRef;
  status: PresenceStatus;
  roomId?: string;
  /** ISO-8601; last time the actor was observed alive. */
  lastSeenAt?: string;
}
