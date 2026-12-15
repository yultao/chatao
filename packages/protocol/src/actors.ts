/** Who is speaking / present in a room. */
export type ActorKind = 'user' | 'bot' | 'system';

/**
 * Bot reply policy stored on the bots row.
 * Enforced by `shouldAutoAct` (see `@chatao/protocol` routing). Default: mention.
 * No bot-level `decide` — that word is a room override only.
 */
export type ActorAutoAct = 'mention' | 'always';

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
 * Role, duty (`description`), and capabilities are server profile fields.
 * Peers build a roster from role and capabilities; duty stays the bot's own
 * standing prompt.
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
   * `mention` (default) | `always`. A room `autoActPolicy` can override this.
   * See `shouldAutoAct`.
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
