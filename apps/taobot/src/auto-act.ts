import {
  shouldAutoAct,
  type AutoActDecision,
  type MessageNewPayload,
  type RoomMessage,
} from '@chatao/protocol';

/**
 * Shared Phase 3 auto-act gate for taobot handlers.
 *
 * - Structured mentions only (optional text `@Name` fallback for Echo smoke).
 * - No self-trigger.
 * - One in-flight task per bot per room (`inFlight` set owned by the handler).
 * - Collaboration depth from server `message.new.collaborationDepth`.
 */
export function decideAutoAct(opts: {
  botId: string;
  message: RoomMessage;
  collaborationDepth?: number;
  hasInFlightTaskInRoom: boolean;
  /** Optional Phase 2 text `@Name` fallback. */
  textMentionFallback?: boolean;
  displayName?: string;
}): AutoActDecision & { viaTextFallback?: boolean } {
  const { botId, message } = opts;

  if (message.sender.id === botId) {
    return { act: false, reason: 'self_trigger' };
  }

  const decision = shouldAutoAct({
    botId,
    sender: message.sender,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    collaborationDepth: opts.collaborationDepth ?? 0,
    hasInFlightTaskInRoom: opts.hasInFlightTaskInRoom,
  });

  if (decision.act) return decision;

  if (
    opts.textMentionFallback &&
    opts.displayName &&
    mentionsBotInText(message.text, opts.displayName) &&
    !opts.hasInFlightTaskInRoom
  ) {
    return { act: true, viaTextFallback: true };
  }

  return decision;
}

export function mentionsBotInText(text: string, displayName: string): boolean {
  if (!displayName.trim()) return false;
  const needle = `@${displayName}`.toLowerCase();
  return text.toLowerCase().includes(needle);
}

export function correlationFor(message: RoomMessage, envelopeCorrelationId?: string): string {
  return envelopeCorrelationId ?? message.correlationId ?? message.id;
}

export function readCollaborationDepth(payload: MessageNewPayload): number {
  return payload.collaborationDepth ?? 0;
}
