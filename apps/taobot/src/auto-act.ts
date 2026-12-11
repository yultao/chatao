import {
  resolveBotAutoActFromEnv,
  shouldAutoAct,
  type AutoActContext,
  type AutoActDecision,
  type AutoActMode,
  type MessageNewPayload,
  type RoomAutoActPolicy,
  type RoomMessage,
} from '@chatao/protocol';

/**
 * Shared auto-act gate for taobot handlers.
 *
 * **Only** delegates to protocol `shouldAutoAct` (bot profile + room policy +
 * mentions + continuity). Optional text `@Name` fallback is Echo-smoke only.
 * Room policy comes from `message.new` / `room.joined` — not from env.
 */
export function decideAutoAct(opts: {
  botId: string;
  message: RoomMessage;
  collaborationDepth?: number;
  hasInFlightTaskInRoom: boolean;
  /** Optional Phase 2 text `@Name` fallback. */
  textMentionFallback?: boolean;
  displayName?: string;
  botAutoAct?: AutoActMode;
  roomPolicy?: RoomAutoActPolicy;
  autoActContinuity?: boolean;
  autoActContext?: AutoActContext;
}): AutoActDecision & { viaTextFallback?: boolean } {
  const { botId, message } = opts;
  const botAutoAct = opts.botAutoAct ?? resolveBotAutoActFromEnv(process.env);
  const roomPolicy = opts.roomPolicy ?? 'default';

  if (message.sender.id === botId) {
    return { act: false, reason: 'self_trigger' };
  }

  const decision = shouldAutoAct({
    botId,
    sender: message.sender,
    text: message.text,
    ...(message.mentions ? { mentions: message.mentions } : {}),
    collaborationDepth: opts.collaborationDepth ?? 0,
    hasInFlightTaskInRoom: opts.hasInFlightTaskInRoom,
    botAutoAct,
    roomPolicy,
    ...(opts.autoActContinuity !== undefined
      ? { autoActContinuity: opts.autoActContinuity }
      : {}),
    ...(opts.autoActContext ? { autoActContext: opts.autoActContext } : {}),
  });

  if (decision.act) return decision;

  if (
    botAutoAct === 'mention' &&
    opts.textMentionFallback &&
    opts.displayName &&
    mentionsBotInText(message.text, opts.displayName) &&
    !opts.hasInFlightTaskInRoom &&
    decision.reason === 'not_mentioned'
  ) {
    return { act: true, via: 'mention', viaTextFallback: true };
  }

  return decision;
}

/** Build shouldAutoAct inputs from a live `message.new` payload + env profile. */
export function autoActInputFromPayload(
  botId: string,
  payload: MessageNewPayload,
  extra?: { hasInFlightTaskInRoom?: boolean; botAutoAct?: AutoActMode },
) {
  return {
    botId,
    sender: payload.message.sender,
    text: payload.message.text,
    ...(payload.message.mentions ? { mentions: payload.message.mentions } : {}),
    ...(payload.collaborationDepth !== undefined
      ? { collaborationDepth: payload.collaborationDepth }
      : {}),
    ...(extra?.hasInFlightTaskInRoom !== undefined
      ? { hasInFlightTaskInRoom: extra.hasInFlightTaskInRoom }
      : {}),
    botAutoAct: extra?.botAutoAct ?? resolveBotAutoActFromEnv(process.env),
    roomPolicy: payload.roomAutoActPolicy ?? 'default',
    ...(payload.autoActContinuity !== undefined
      ? { autoActContinuity: payload.autoActContinuity }
      : {}),
    ...(payload.autoActContext ? { autoActContext: payload.autoActContext } : {}),
  };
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
