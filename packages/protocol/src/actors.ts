/** Who is speaking / present in a room. */
export type ActorKind = 'user' | 'bot' | 'system';

/**
 * Bot auto-act preference announced on the profile / `bot.register`.
 * Enforced by `shouldAutoAct` (see `@chatao/protocol` routing). Default: mention.
 */
export type ActorAutoAct = 'mention' | 'always' | 'never';

/**
 * Public identity for room members, message senders, and presence fan-out.
 * Bots SHOULD populate discovery fields (`role`, `description`, `capabilities`)
 * via `bot.register` so peers can build a room roster without knowing the runtime.
 */
export interface ActorRef {
  id: string;
  kind: ActorKind;
  displayName?: string;
  avatarUrl?: string;
  /** Short duty label for agent discovery (e.g. "echo", "code-review"). */
  role?: string;
  /** What this participant can do — primary discovery text for LLM rosters. */
  description?: string;
  /** Free-form capability tags (e.g. "echo", "openai", "claude-code"). */
  capabilities?: string[];
  /**
   * Bot-only: when this participant auto-acts on room messages.
   * `mention` (default) | `always` | `never`. See `shouldAutoAct`.
   */
  autoAct?: ActorAutoAct;
}

export type PresenceStatus = 'online' | 'offline' | 'away';

export interface PresenceState {
  actor: ActorRef;
  status: PresenceStatus;
  roomId?: string;
  /** ISO-8601; last time the actor was observed alive. */
  lastSeenAt?: string;
}
