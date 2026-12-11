import type { ActorRef } from './actors.js';
import type { MentionRosterMember, MessageMention } from './mentions.js';
import { mentionedBotIds, mentionsFromMessage } from './mentions.js';
import { ProtocolLimits } from './envelope.js';

/**
 * Unified auto-act policy (Protocol v1).
 *
 * Layers (resolved inside `shouldAutoAct` only — no special-case rooms/runtimes):
 *
 * 1. **Bot profile `autoAct`** (default `mention`): `mention` | `always`
 * 2. **Room policy `autoActPolicy`** (optional): `default` | `bots_decide` | `mention_only` | `open`
 * 3. **Continuity** when room `autoActContinuity` is true (default true):
 *    for **human** senders only — reply-to that bot, or room active-interlocutor
 *
 * Examples / SDK / taobot MUST call only `shouldAutoAct(...)` with these inputs.
 */

/** Bot-level preference (`ActorRef.autoAct` / `CHATAO_BOT_AUTO_ACT`). */
export type AutoActMode = 'mention' | 'always';

/**
 * Room-level overlay (`Room.autoActPolicy` when persisted; pass as `roomPolicy`).
 *
 * - `default` / `bots_decide`: each bot’s own `autoAct` wins
 * - `mention_only`: force mention-gated (+ continuity if enabled); ignore bot `always`
 * - `open`: treat every bot as `always` for **non-bot** senders
 *   (peer bot messages still need @mention — anti-cascade; no peer continuity)
 */
export type RoomAutoActPolicy = 'default' | 'bots_decide' | 'mention_only' | 'open';

/**
 * Continuity hints from the server (`message.new.autoActContext`).
 * Prefer these over text parsing.
 */
export interface AutoActContext {
  /** Bot id of the durable message this one replies to, when that sender is a bot. */
  replyToBotId?: string;
  /**
   * Active interlocutor for this human sender in this room
   * (last @mentioned by them, or last bot that replied to them).
   */
  activeBotId?: string;
}

export interface ShouldAutoActInput {
  /** Bot considering whether to start work. */
  botId: string;
  /** Sender of the durable room message. */
  sender: ActorRef;
  mentions?: readonly MessageMention[];
  /**
   * Durable message text. When present, id/kind-annotated @mentions like
   * `@Developer (id=bot_seed_developer kind=bot)` are merged into `mentions`
   * so peer-bot handoffs still wake the target under open/always anti-cascade.
   * Bare `@DisplayName` also merges when `members` (room roster) is provided.
   */
  text?: string;
  /**
   * Room roster for bare `@DisplayName` resolution (same as Composer text scan).
   * Prefer server-enriched `mentions[]`; pass members when text may be bare-@.
   */
  members?: readonly MentionRosterMember[];
  /**
   * Bot profile mode (default `mention`).
   * Alias of historical `autoAct` field name — prefer `botAutoAct`.
   */
  botAutoAct?: AutoActMode;
  /** @deprecated Use `botAutoAct`. */
  autoAct?: AutoActMode;
  /**
   * Room policy (default `default` ≡ `bots_decide`).
   * Alias: `roomAutoActPolicy`.
   */
  roomPolicy?: RoomAutoActPolicy;
  /** @deprecated Use `roomPolicy`. */
  roomAutoActPolicy?: RoomAutoActPolicy;
  /**
   * When true (default), `mention`-effective bots may act via continuity on
   * **human** messages (reply-to / active interlocutor) without a fresh @.
   * Peer bot messages never use continuity — only structured @ wakes them
   * (so A @ B does not re-wake prior assigner C via reply-to).
   * Room flag `autoActContinuity`; set false to require structured mentions
   * (unless effective mode is `always`).
   */
  autoActContinuity?: boolean;
  /**
   * Continuity addressing from the server.
   * Equivalent fields may also be passed flat as `replyToBotId` / `activeInterlocutorBotId`.
   */
  autoActContext?: AutoActContext;
  /** Flat: bot id of reply-to message sender when that sender is a bot. */
  replyToBotId?: string;
  /** Flat: room active interlocutor bot id for this human sender. */
  activeInterlocutorBotId?: string;
  /**
   * Current collaboration depth for this correlation chain (0 = human/root message).
   */
  collaborationDepth?: number;
  /** Whether this bot already has an in-flight task in this room. */
  hasInFlightTaskInRoom?: boolean;
}

export type AutoActDecision =
  | { act: true; via: 'mention' | 'continuation' | 'always' }
  | {
      act: false;
      reason:
        | 'not_mentioned'
        | 'self_trigger'
        | 'in_flight_limit'
        | 'collaboration_chain_limit';
    };

/**
 * Resolve effective bot mode after applying room policy.
 * `open` promotes to `always`. `mention_only` demotes `always` → `mention`.
 */
export function resolveEffectiveAutoAct(
  botAutoAct: AutoActMode,
  roomPolicy: RoomAutoActPolicy,
): AutoActMode {
  if (roomPolicy === 'open') return 'always';
  if (roomPolicy === 'mention_only' && botAutoAct === 'always') return 'mention';
  return botAutoAct;
}

/** True when continuity context addresses this bot. */
export function isContinuationAddressed(
  botId: string,
  ctx: AutoActContext | undefined,
): boolean {
  if (!ctx) return false;
  if (ctx.replyToBotId && ctx.replyToBotId === botId) return true;
  if (ctx.activeBotId && ctx.activeBotId === botId) return true;
  return false;
}

function mergeAutoActContext(input: ShouldAutoActInput): AutoActContext | undefined {
  const replyToBotId = input.replyToBotId ?? input.autoActContext?.replyToBotId;
  const activeBotId =
    input.activeInterlocutorBotId ?? input.autoActContext?.activeBotId;
  if (!replyToBotId && !activeBotId) return input.autoActContext;
  return {
    ...(replyToBotId ? { replyToBotId } : {}),
    ...(activeBotId ? { activeBotId } : {}),
  };
}

/**
 * Who *receives* `message.new`: every room subscriber. Delivery ≠ auto-act.
 *
 * Who *auto-acts*: resolved solely here from bot profile + room policy +
 * mentions + continuity. Callers must not reimplement Glass/Forge/etc. branches.
 *
 * Anti-cascade: `open` / bot `always` means reply to **humans** without `@`.
 * Peer bot messages never take the `always` shortcut and never use continuity
 * (reply-to / active interlocutor). Only a structured @mention (including
 * id/kind-annotated text) wakes a peer — so Developer @ Tester does not re-wake
 * Designer just because the message replies to Designer's prior post.
 */
export function shouldAutoAct(input: ShouldAutoActInput): AutoActDecision {
  const { botId, sender } = input;
  const mentions = mentionsFromMessage({
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.mentions !== undefined ? { mentions: input.mentions } : {}),
    ...(input.members !== undefined ? { members: input.members } : {}),
  });
  const depth = input.collaborationDepth ?? 0;
  const botAutoAct: AutoActMode = input.botAutoAct ?? input.autoAct ?? 'mention';
  const roomPolicy: RoomAutoActPolicy =
    input.roomPolicy ?? input.roomAutoActPolicy ?? 'default';
  const continuityEnabled = input.autoActContinuity !== false;
  const ctx = mergeAutoActContext(input);

  // Anti-noise: never self-trigger on own durable messages.
  if (sender.kind === 'bot' && sender.id === botId) {
    return { act: false, reason: 'self_trigger' };
  }

  const effective = resolveEffectiveAutoAct(botAutoAct, roomPolicy);

  let via: 'mention' | 'continuation' | 'always' | undefined;

  // `always` / room `open` applies to non-bot senders only. Peer bots must be
  // @mentioned (never continuity) so open / mention_only rooms do not peer-cascade.
  const peerBotSender = sender.kind === 'bot' && sender.id !== botId;
  if (effective === 'always' && !peerBotSender) {
    via = 'always';
  } else {
    // effective === 'mention', or peer bot under always/open
    const mentioned = mentionedBotIds(mentions);
    if (mentioned.includes(botId)) {
      via = 'mention';
    } else if (
      // Continuity is human-only (§7.3). Peer @ must not wake prior assigners
      // via replyToBotId / activeBotId.
      !peerBotSender &&
      continuityEnabled &&
      isContinuationAddressed(botId, ctx)
    ) {
      via = 'continuation';
    }
    if (!via) {
      return { act: false, reason: 'not_mentioned' };
    }
  }

  if (input.hasInFlightTaskInRoom) {
    return { act: false, reason: 'in_flight_limit' };
  }

  if (depth >= ProtocolLimits.maxCollaborationChainDepth) {
    return { act: false, reason: 'collaboration_chain_limit' };
  }

  return { act: true, via };
}

/**
 * Parse `CHATAO_BOT_AUTO_ACT` / profile strings into an AutoActMode.
 * Unknown values and retired `never`/`off`/`none` fall back to `mention`.
 */
export function parseAutoActMode(raw: string | undefined | null): AutoActMode {
  const v = raw?.trim().toLowerCase();
  if (v === 'always' || v === 'all' || v === 'any') return 'always';
  // Retired silent-listener mode — treat as mention (or omit at call sites).
  if (v === 'never' || v === 'off' || v === 'none') return 'mention';
  return 'mention';
}

/**
 * Resolve bot auto-act from env: `CHATAO_BOT_AUTO_ACT` only.
 * Defaults to `mention` when unset. Callers typically pass `process.env`.
 */
export function resolveBotAutoActFromEnv(
  env: Record<string, string | undefined> = {},
): AutoActMode {
  return parseAutoActMode(env.CHATAO_BOT_AUTO_ACT);
}

/** Parse room `autoActPolicy` strings; unknown → `default`. */
export function parseRoomAutoActPolicy(
  raw: string | undefined | null,
): RoomAutoActPolicy {
  const v = raw?.trim().toLowerCase();
  if (v === 'mention_only' || v === 'mention-only' || v === 'strict') {
    return 'mention_only';
  }
  if (v === 'open' || v === 'always') return 'open';
  if (v === 'bots_decide' || v === 'bots-decide' || v === 'respect_bot') {
    return 'bots_decide';
  }
  return 'default';
}

/**
 * Idempotency key for `message.send` retries.
 * Prefer explicit clientMessageId; fall back to envelope id.
 */
export function messageIdempotencyKey(opts: {
  envelopeId: string;
  clientMessageId?: string;
}): string {
  return opts.clientMessageId ?? opts.envelopeId;
}

/**
 * Next collaboration depth for a durable message in a correlation chain.
 * Non-bot senders reset the chain to `0`. Bot senders increment prior tip by 1.
 */
export function nextCollaborationDepth(opts: {
  senderKind: ActorRef['kind'];
  previousDepth?: number;
}): number {
  if (opts.senderKind !== 'bot') return 0;
  return (opts.previousDepth ?? 0) + 1;
}

/** True when a receiver at this depth may still auto-act under ProtocolLimits. */
export function collaborationDepthAllowsAutoAct(depth: number): boolean {
  return depth < ProtocolLimits.maxCollaborationChainDepth;
}
