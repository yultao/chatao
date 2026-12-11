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

export function isActiveKind(kind: RuntimeEventKind): boolean {
  return (
    kind === 'thinking' ||
    kind === 'tool_call' ||
    kind === 'tool_result' ||
    kind === 'status' ||
    kind === 'custom'
  );
}

/**
 * Merge live Runtime Events so one bot can show Thinking + Streaming rows
 * at once. Same actor+kind replaces; terminal kinds clear prior actives.
 */
export function mergeLiveBotEvents(
  prev: EventNewPayload[],
  payload: EventNewPayload,
  limit = 12,
): EventNewPayload[] {
  if (payload.kind === 'completed' || payload.kind === 'failed') {
    return [...prev.filter((e) => e.actor.id !== payload.actor.id), payload].slice(-limit);
  }

  const next = prev.filter((e) => {
    if (e.actor.id !== payload.actor.id) return true;
    if (e.kind === 'completed' || e.kind === 'failed') return false;
    // Replace prior event of the same kind for this actor.
    if (e.kind === payload.kind) return false;
    return true;
  });
  return [...next, payload].slice(-limit);
}

export function applyBotEvent(
  prev: Record<string, BotRuntimeStatus>,
  event: EventNewPayload,
): Record<string, BotRuntimeStatus> {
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
