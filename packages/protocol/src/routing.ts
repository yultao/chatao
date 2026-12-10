import type { ActorRef } from './actors.js';
import type { MessageMention } from './mentions.js';
import { mentionedBotIds } from './mentions.js';
import { ProtocolLimits } from './envelope.js';

/**
 * Routing & anti-noise helpers.
 * These encode Protocol v1 rules for implementers; the server is the enforcer.
 */

export interface ShouldAutoActInput {
  /** Bot considering whether to start work. */
  botId: string;
  /** Sender of the durable room message. */
  sender: ActorRef;
  mentions?: readonly MessageMention[];
  /**
   * Current collaboration depth for this correlation chain (0 = human/root message).
   * Increment when a bot reply @mentions another bot that will auto-act.
   */
  collaborationDepth?: number;
  /** Whether this bot already has an in-flight task in this room. */
  hasInFlightTaskInRoom?: boolean;
}

export type AutoActDecision =
  | { act: true }
  | {
      act: false;
      reason:
        | 'not_mentioned'
        | 'self_trigger'
        | 'in_flight_limit'
        | 'collaboration_chain_limit';
    };

/**
 * Who *receives* `message.new`: every subscriber currently joined to the room
 * (humans and bots). Delivery ≠ auto-act.
 *
 * Who *auto-acts* by default: only bots listed in structured `mentions` with
 * `kind: 'bot'`, subject to anti-noise rules below.
 */
export function shouldAutoAct(input: ShouldAutoActInput): AutoActDecision {
  const { botId, sender, mentions } = input;
  const depth = input.collaborationDepth ?? 0;
  const mentioned = mentionedBotIds(mentions);

  if (!mentioned.includes(botId)) {
    return { act: false, reason: 'not_mentioned' };
  }

  // No self-trigger: a bot must not auto-act on its own durable messages.
  if (sender.kind === 'bot' && sender.id === botId) {
    return { act: false, reason: 'self_trigger' };
  }

  if (input.hasInFlightTaskInRoom) {
    return { act: false, reason: 'in_flight_limit' };
  }

  if (depth >= ProtocolLimits.maxCollaborationChainDepth) {
    return { act: false, reason: 'collaboration_chain_limit' };
  }

  return { act: true };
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
