import type { EventNewPayload, RuntimeEventKind } from '@chatao/protocol';

export type BotRuntimeStatus = {
  kind: RuntimeEventKind;
  summary?: string;
  updatedAt: string;
  taskId?: string;
  /** Accumulated assistant stream text from event.data when present. */
  streamText?: string;
  /** Accumulated model thinking / reasoning (ephemeral Runtime Event only). */
  thinkingText?: string;
};

function dataRecord(event: EventNewPayload): Record<string, unknown> | undefined {
  const data = event.data;
  if (!data || typeof data !== 'object') return undefined;
  return data as Record<string, unknown>;
}

/** True when a runtime event carries incremental model stream chrome. */
export function isStreamDeltaEvent(event: EventNewPayload): boolean {
  const data = dataRecord(event);
  if (!data) return false;
  return (
    data.stream === true ||
    typeof data.stream_delta === 'string' ||
    typeof data.text === 'string' ||
    typeof data.thinking === 'string'
  );
}

/** Thinking / reasoning stream (not the assistant reply draft). */
export function isThinkingStreamEvent(event: EventNewPayload): boolean {
  if (event.kind !== 'thinking') return false;
  const data = dataRecord(event);
  if (!data) return false;
  if (data.stream_channel === 'thinking') return true;
  if (typeof data.thinking === 'string' && data.thinking.length > 0) return true;
  // Streamy thinking publishes put the body in data.text too.
  return data.stream === true && typeof data.text === 'string' && data.text.length > 0;
}

/** Assistant reply draft stream (`status` with stream fields). */
export function isAssistantStreamEvent(event: EventNewPayload): boolean {
  if (event.kind !== 'status') return false;
  const data = dataRecord(event);
  if (!data) return false;
  if (data.stream_channel === 'thinking') return false;
  return isStreamDeltaEvent(event);
}

export function streamTextFromEvent(event: EventNewPayload): string | undefined {
  const data = dataRecord(event);
  if (data) {
    if (isThinkingStreamEvent(event)) {
      if (typeof data.thinking === 'string' && data.thinking.length) return data.thinking;
      if (typeof data.text === 'string' && data.text.length) return data.text;
    }
    if (typeof data.text === 'string' && data.text.length) return data.text;
  }
  if (event.summary) return event.summary;
  return undefined;
}

export function thinkingTextFromEvent(event: EventNewPayload): string | undefined {
  const data = dataRecord(event);
  if (data && typeof data.thinking === 'string' && data.thinking.length) {
    return data.thinking;
  }
  if (isThinkingStreamEvent(event)) return streamTextFromEvent(event);
  return undefined;
}

/** Map event stream kinds to short UI labels. */
export function statusLabel(kind: RuntimeEventKind, streaming = false): string {
  // Thinking stays "Thinking" even while the thinking body streams.
  if (kind === 'thinking') return 'Thinking';
  if (streaming) return 'Streaming';
  switch (kind) {
    case 'tool_call':
      return 'Running';
    case 'tool_result':
      return 'Running';
    case 'status':
      return 'Running';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'custom':
      return 'Working';
    default:
      return 'Working';
  }
}

/** True while a bot is mid-turn. Member list shows this as a breathing dot. */
export function isBotBusy(runtime: BotRuntimeStatus | undefined): boolean {
  return Boolean(runtime && isActiveKind(runtime.kind));
}

export function isActiveKind(kind: RuntimeEventKind): boolean {
  // `wake` is an icon under a message, not the in-progress card.
  return (
    kind === 'thinking' ||
    kind === 'tool_call' ||
    kind === 'tool_result' ||
    kind === 'status' ||
    kind === 'custom'
  );
}

/** Message id a wake ack points at, or null when the event is not a wake. */
export function wakeTargetMessageId(event: EventNewPayload): string | null {
  if (event.kind !== 'wake') return null;
  const messageId = dataRecord(event)?.messageId;
  return typeof messageId === 'string' && messageId.trim() ? messageId : null;
}

/**
 * One temporary card per bot. A newer phase (running, thinking, streaming,
 * or a terminal kind) replaces every earlier event from that actor.
 * Other bots' cards stay.
 */
export function mergeLiveBotEvents(
  prev: EventNewPayload[],
  payload: EventNewPayload,
  limit = 12,
): EventNewPayload[] {
  if (payload.kind === 'wake') return prev;
  const prior = prev.find((e) => e.actor.id === payload.actor.id);
  const next = prev.filter((e) => e.actor.id !== payload.actor.id);
  // A phase change (thinking -> tool -> thinking) replaces the card, but the
  // accumulated thinking must not vanish with it: carry it into the new
  // event when the producer did not include it.
  const priorThinking = prior ? thinkingTextFromEvent(prior) : undefined;
  const merged =
    priorThinking && !thinkingTextFromEvent(payload) && isActiveKind(payload.kind)
      ? { ...payload, data: { ...(dataRecord(payload) ?? {}), thinking: priorThinking } }
      : payload;
  return [...next, merged].slice(-limit);
}

/**
 * Latest active Runtime Event per bot, oldest card first.
 * Defensive for snapshots that still carry more than one kind.
 */
export function inProgressCards(events: EventNewPayload[]): EventNewPayload[] {
  const byActor = new Map<string, EventNewPayload>();
  for (const ev of events) {
    if (!isActiveKind(ev.kind)) continue;
    const prev = byActor.get(ev.actor.id);
    if (!prev || ev.createdAt >= prev.createdAt) byActor.set(ev.actor.id, ev);
  }
  return [...byActor.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Drop a bot's in-progress card once its durable reply is in the room. */
export function dropInProgressEvents(
  prev: EventNewPayload[],
  actorId: string,
): EventNewPayload[] {
  return prev.filter((e) => e.actor.id !== actorId || !isActiveKind(e.kind));
}

/** Clear the member-list badge for a bot whose reply just landed. */
export function dropInProgressStatus(
  prev: Record<string, BotRuntimeStatus>,
  actorId: string,
): Record<string, BotRuntimeStatus> {
  const cur = prev[actorId];
  if (!cur || !isActiveKind(cur.kind)) return prev;
  const next = { ...prev };
  delete next[actorId];
  return next;
}

export function applyBotEvent(
  prev: Record<string, BotRuntimeStatus>,
  event: EventNewPayload,
): Record<string, BotRuntimeStatus> {
  if (event.kind === 'wake') return prev;
  if (event.actor.kind !== 'bot') return prev;
  const next = { ...prev };
  const prior = prev[event.actor.id];
  const streamText = isThinkingStreamEvent(event) ? undefined : streamTextFromEvent(event);
  const thinkingText = thinkingTextFromEvent(event);

  if (event.kind === 'completed' || event.kind === 'failed') {
    // Keep briefly so the UI can flash Completed/Failed, then callers may clear.
    next[event.actor.id] = {
      kind: event.kind,
      ...(event.summary ? { summary: event.summary } : {}),
      updatedAt: event.createdAt,
      ...(event.taskId ? { taskId: event.taskId } : {}),
    };
    return next;
  }

  next[event.actor.id] = {
    kind: event.kind,
    ...(event.summary ? { summary: event.summary } : {}),
    updatedAt: event.createdAt,
    ...(event.taskId ? { taskId: event.taskId } : {}),
    // Preserve the other channel when only one stream updates.
    ...(streamText
      ? { streamText }
      : prior?.streamText && event.kind === 'thinking'
        ? { streamText: prior.streamText }
        : {}),
    ...(thinkingText
      ? { thinkingText }
      : prior?.thinkingText && event.kind !== 'thinking'
        ? { thinkingText: prior.thinkingText }
        : {}),
  };
  return next;
}
