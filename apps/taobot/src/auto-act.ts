import {
  resolveBotAutoActFromEnv,
  resolveEffectiveAutoAct,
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
 * **Only** delegates to protocol `shouldAutoAct` (bot `autoAct` + room override + hard rules).
 * Optional text `@Name` fallback is Echo-smoke only.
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
  autoActContext?: AutoActContext;
}): AutoActDecision & { viaTextFallback?: boolean } {
  const { botId, message } = opts;
  const botAutoAct = opts.botAutoAct ?? resolveBotAutoActFromEnv(process.env);
  const roomPolicy = opts.roomPolicy ?? 'decide';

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
    ...(opts.autoActContext ? { autoActContext: opts.autoActContext } : {}),
  });

  if (decision.act) return decision;

  const effective = resolveEffectiveAutoAct(botAutoAct, roomPolicy);
  if (
    effective === 'mention' &&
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
  extra?: {
    hasInFlightTaskInRoom?: boolean;
    botAutoAct?: AutoActMode;
    roomPolicy?: RoomAutoActPolicy;
  },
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
    roomPolicy: extra?.roomPolicy ?? payload.roomAutoActPolicy ?? 'decide',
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
