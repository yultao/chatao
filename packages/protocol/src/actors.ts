/** Who is speaking / present in a room. */
export type ActorKind = 'user' | 'bot' | 'system';

/**
 * Bot auto-act preference announced on the profile / `bot.register`.
 * Enforced by `shouldAutoAct` (see `@chatao/protocol` routing). Default: mention.
 */
export type ActorAutoAct = 'mention' | 'always' | 'decide';

/**
 * Safe runtime identity reported by the bot on `bot.register`.
 * Read-only for UI / peers — bot-side report only, not an editable
 * room/server source of truth. Omit secrets, API keys, and local paths.
 */
export interface BotRuntimeIdentity {
  /** Implementation type, e.g. "claude-code" | "openai" | "echo" | "cursor-agent". */
  implementation: string;
  /** Model id/name when the runtime uses one. */
  model?: string;
  /** Backend provider when relevant (e.g. "anthropic", "ollama", "openai"). */
  provider?: string;
  /**
   * Additional safe launch/runtime params (booleans, numbers, short strings).
   * Server strips secret-like keys and path-like values.
   */
  params?: Record<string, string | number | boolean>;
}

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
   * `mention` (default) | `always` | `decide`. See `shouldAutoAct`.
   * The room does not override this.
   */
  autoAct?: ActorAutoAct;
  /**
   * Bot-only: safe runtime identity from `bot.register`
   * (implementation / model / provider / params). UI shows read-only.
   */
  runtime?: BotRuntimeIdentity;
}

export type PresenceStatus = 'online' | 'offline' | 'away';

export interface PresenceState {
  actor: ActorRef;
  status: PresenceStatus;
  roomId?: string;
  /** ISO-8601; last time the actor was observed alive. */
  lastSeenAt?: string;
}
