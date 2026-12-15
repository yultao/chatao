import type { ActorRef } from './actors.js';
import type { MessageMention } from './mentions.js';
import { mentionedBotIds, mentionsFromMessage } from './mentions.js';
import { ProtocolLimits } from './envelope.js';

/**
 * Unified auto-act policy (Protocol v1).
 *
 * Two layers, resolved only here:
 * - **Bot** `autoAct`: `mention` | `always` (there is no bot-level `decide`)
 * - **Room** `autoActPolicy`: an override, not a second copy of the bot setting
 *   - `mention` — force every bot in the room down to `mention`
 *   - `decide` — do not override; each bot uses its own setting
 *   - a room with a flow id is `mention` only; no flow keeps either
 *   - there is no room-level `always`: a panel of always bots is `decide`
 *     plus each bot's own `always` (stored legacy `always`/`open` → `decide`)
 *
 * `always` means every non-bot message that does not explicitly @ someone
 * else, plus a peer `@`. A human @ of one bot wakes only the mentioned
 * bots; unmentioned always bots stand down. It does not wake a peer on
 * plain text. Who a reply `@`-mentions is not decided here. The
 * room only stores a flow id. That flow's own code may replace mentions
 * before the message is stored. Duty text does not name that next hop.
 *
 * Hard rules (always applied here, not in duty text):
 * 1. Continuity is human↔bot only. A bot message never continues a thread.
 * 2. A bot never wakes itself: own messages are not triggers, and a sender's
 *    @ of itself is ignored.
 * 3. Collaboration turn limit (`collaborationDepth`).
 *
 * One reply per inbound message is enforced when the bot sends, not here.
 *
 * Examples / SDK / taobot MUST call only `shouldAutoAct(...)` with these inputs.
 */

/** Bot-level preference (`ActorRef.autoAct` / `CHATAO_BOT_AUTO_ACT`). */
export type AutoActMode = 'mention' | 'always';

/**
 * Room-level override (`Room.autoActPolicy`). Not a bot mode.
 *
 * - `mention` — force every bot down to mention-only (formerly `mention_only`)
 * - `decide` — do not override (formerly room `default` / `bots_decide`;
 *   retired room `always` / `open` also read as `decide`)
 */
export type RoomAutoActPolicy = 'mention' | 'decide';

/**
 * Continuity hints from the server (`message.new.autoActContext`).
 * Prefer these over text parsing.
 */
export interface AutoActContext {
  /** Bot id of the durable message this one replies to, when that sender is a bot. */
  replyToBotId?: string;
  /**
   * This human's active bot in the room (set when they @ or reply to a bot).
   * Later messages from that human with no @ keep this id until they
   * @-mention someone else, or someone else speaks.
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
   * as an optional redundant signal (senders should already populate
   * structured `mentions[]`). Bare `@DisplayName` is not a wake signal.
   */
  text?: string;
  /**
   * Bot profile mode (default `mention`).
   * Alias of historical `autoAct` field name — prefer `botAutoAct`.
   */
  botAutoAct?: AutoActMode;
  /** @deprecated Use `botAutoAct`. */
  autoAct?: AutoActMode;
  /**
   * Room override (default `decide`: do not override).
   * Alias: `roomAutoActPolicy`.
   */
  roomPolicy?: RoomAutoActPolicy;
  /** @deprecated Use `roomPolicy`. */
  roomAutoActPolicy?: RoomAutoActPolicy;
  /**
   * Continuity addressing from the server (human↔bot only).
   * Equivalent fields may also be passed flat as `replyToBotId` / `activeInterlocutorBotId`.
   */
  autoActContext?: AutoActContext;
  /** Flat: bot id of reply-to message sender when that sender is a bot. */
  replyToBotId?: string;
  /** Flat: this human's active bot id in the room. */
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
 * Apply the room override. `mention` demotes every bot. `decide` leaves
 * the bot's own `always` or `mention` in place.
 */
export function resolveEffectiveAutoAct(
  botAutoAct: AutoActMode,
  roomPolicy: RoomAutoActPolicy,
): AutoActMode {
  if (roomPolicy === 'mention') return 'mention';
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

/**
 * True when structured mentions name another person or another bot.
 * The sender's own id does not count. A room mention does not count.
 * `exceptBotId` is the bot already in continuity: an @ of that bot is not
 * "someone else".
 */
export function mentionsSomeoneElse(
  mentions: readonly MessageMention[] | undefined,
  opts: { senderId?: string; exceptBotId?: string } = {},
): boolean {
  if (!mentions?.length) return false;
  for (const mention of mentions) {
    if (!mention.id) continue;
    if (mention.kind === 'user' && mention.id !== opts.senderId) return true;
    if (
      mention.kind === 'bot' &&
      mention.id !== opts.senderId &&
      mention.id !== opts.exceptBotId
    ) {
      return true;
    }
  }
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
 * Who *auto-acts*: the bot's `autoAct` after the room override, plus the hard
 * rules. Callers must not reimplement per-room or per-runtime branches.
 * This function does not strip @ targets. Mention replacement is the
 * assigned flow's code, before persist — not inside this gate, and not in
 * duty text. The room does not choose edges or remember a step.
 */
export function shouldAutoAct(input: ShouldAutoActInput): AutoActDecision {
  const { botId, sender } = input;
  const mentions = mentionsFromMessage({
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.mentions !== undefined ? { mentions: input.mentions } : {}),
  });
  const depth = input.collaborationDepth ?? 0;
  const botAutoAct: AutoActMode = input.botAutoAct ?? input.autoAct ?? 'mention';
  const roomPolicy: RoomAutoActPolicy =
    input.roomPolicy ?? input.roomAutoActPolicy ?? 'decide';
  const effective = resolveEffectiveAutoAct(botAutoAct, roomPolicy);
  const ctx = mergeAutoActContext(input);

  // Own durable message is never a trigger, including a self-@.
  if (sender.kind === 'bot' && sender.id === botId) {
    return { act: false, reason: 'self_trigger' };
  }

  // A sender's @ of itself does not wake anyone. Our own id still counts when
  // someone else @s us.
  const mentionedMe = mentionedBotIds(mentions).some(
    (id) => id === botId && id !== sender.id,
  );
  const peerBotSender = sender.kind === 'bot' && sender.id !== botId;

  let via: 'mention' | 'continuation' | 'always' | undefined;

  if (effective === 'always') {
    // Human (and other non-bot) messages wake these bots — unless the
    // message explicitly @s someone else and not this bot: an addressed
    // message wakes only the mentioned bots, always bots stand down.
    // Peer messages do not continue a thread — only an explicit @ does.
    if (!peerBotSender) {
      if (
        mentionedMe ||
        !mentionsSomeoneElse(mentions, { senderId: sender.id, exceptBotId: botId })
      ) {
        via = 'always';
      }
    } else if (mentionedMe) via = 'mention';
  } else if (mentionedMe) {
    via = 'mention';
  } else if (
    !peerBotSender &&
    isContinuationAddressed(botId, ctx) &&
    !mentionsSomeoneElse(mentions, { senderId: sender.id, exceptBotId: botId })
  ) {
    // Human messages with no @ of someone else. Never bot-to-bot.
    via = 'continuation';
  }

  if (!via) {
    return { act: false, reason: 'not_mentioned' };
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
 * Unknown values, retired `never`/`off`/`none`, and retired bot-level `decide`
 * fall back to `mention`. Room words are not bot modes.
 */
export function parseAutoActMode(raw: string | undefined | null): AutoActMode {
  const v = raw?.trim().toLowerCase();
  if (v === 'always' || v === 'all' || v === 'any') return 'always';
  // Retired silent-listener mode and retired bot-level `decide`.
  if (v === 'never' || v === 'off' || v === 'none' || v === 'decide') return 'mention';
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

/**
 * A room with a flow id is mention-only.
 * No flow (null, omitted, or blank) keeps `policy`.
 */
export function roomAutoActPolicyForFlow(
  flowId: string | null | undefined,
  policy: RoomAutoActPolicy,
): RoomAutoActPolicy {
  if (typeof flowId === 'string' && flowId.trim()) return 'mention';
  return policy;
}

/**
 * Read a stored room policy. Public values are `mention` | `decide`.
 * Leftover stored names are rewritten here and must not be sent as public names:
 * retired room `always` / `open` → `decide`, `mention_only` → `mention`,
 * `bots_decide` and old `default` → `decide`.
 */
export function parseRoomAutoActPolicy(
  raw: string | undefined | null,
): RoomAutoActPolicy {
  const v = raw?.trim().toLowerCase();
  if (v === 'always' || v === 'open') return 'decide';
  if (v === 'mention' || v === 'mention_only' || v === 'mention-only' || v === 'strict') {
    return 'mention';
  }
  if (
    v === 'decide' ||
    v === 'default' ||
    v === 'bots_decide' ||
    v === 'bots-decide' ||
    v === 'respect_bot'
  ) {
    return 'decide';
  }
  return 'decide';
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
