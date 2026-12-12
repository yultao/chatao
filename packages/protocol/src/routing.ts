import type { ActorRef } from './actors.js';
import type { MessageMention } from './mentions.js';
import { mentionedBotIds, mentionsFromMessage } from './mentions.js';
import { ProtocolLimits } from './envelope.js';

/**
 * Unified auto-act policy (Protocol v1).
 *
 * Whether a bot replies is only that bot's `autoAct`:
 * - `mention` — structured @, or one human follow-up without @
 * - `always` — every non-bot message, plus a peer @ 
 * - `decide` — same wake set as `always` (human messages and peer @);
 *   the bot's duty chooses whether to post
 *
 * The room does not define a collaboration flow. Who a reply @-mentions is
 * the duty, not this function.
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
export type AutoActMode = 'mention' | 'always' | 'decide';

/**
 * Continuity hints from the server (`message.new.autoActContext`).
 * Prefer these over text parsing.
 */
export interface AutoActContext {
  /** Bot id of the durable message this one replies to, when that sender is a bot. */
  replyToBotId?: string;
  /**
   * This human's active bot in the room (set when they @ or reply to a bot).
   * Server clears after one plain follow-up, or if someone else speaks.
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
  | { act: true; via: 'mention' | 'continuation' | 'always' | 'decide' }
  | {
      act: false;
      reason:
        | 'not_mentioned'
        | 'self_trigger'
        | 'in_flight_limit'
        | 'collaboration_chain_limit';
    };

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
 * Who *auto-acts*: this bot's `autoAct` plus the hard rules. Callers must not
 * reimplement per-room or per-runtime branches. Duty text decides which peers
 * a reply @-mentions; it does not decide these gates.
 */
export function shouldAutoAct(input: ShouldAutoActInput): AutoActDecision {
  const { botId, sender } = input;
  const mentions = mentionsFromMessage({
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.mentions !== undefined ? { mentions: input.mentions } : {}),
  });
  const depth = input.collaborationDepth ?? 0;
  const botAutoAct: AutoActMode = input.botAutoAct ?? input.autoAct ?? 'mention';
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

  let via: 'mention' | 'continuation' | 'always' | 'decide' | undefined;

  if (botAutoAct === 'always' || botAutoAct === 'decide') {
    // Human (and other non-bot) messages wake these bots. Peer messages do
    // not continue a thread — only an explicit @ does. `decide` still lets
    // the duty choose silence after the wake.
    if (!peerBotSender) via = botAutoAct === 'decide' ? 'decide' : 'always';
    else if (mentionedMe) via = botAutoAct === 'decide' ? 'decide' : 'mention';
  } else if (mentionedMe) {
    via = 'mention';
  } else if (!peerBotSender && isContinuationAddressed(botId, ctx)) {
    // One human follow-up without @. Never bot-to-bot.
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
 * Unknown values and retired `never`/`off`/`none` fall back to `mention`.
 */
export function parseAutoActMode(raw: string | undefined | null): AutoActMode {
  const v = raw?.trim().toLowerCase();
  if (v === 'always' || v === 'all' || v === 'any') return 'always';
  if (v === 'decide') return 'decide';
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
