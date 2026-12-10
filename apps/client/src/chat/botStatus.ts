import type { EventNewPayload, RuntimeEventKind } from '@chatao/protocol';

export type BotRuntimeStatus = {
  kind: RuntimeEventKind;
  summary?: string;
  updatedAt: string;
  taskId?: string;
  /** Accumulated stream text from event.data when present. */
  streamText?: string;
};

/** True when a runtime event carries incremental model stream chrome. */
export function isStreamDeltaEvent(event: EventNewPayload): boolean {
  const data = event.data;
  if (!data || typeof data !== 'object') return false;
  return data.stream === true || typeof data.stream_delta === 'string' || typeof data.text === 'string';
}

export function streamTextFromEvent(event: EventNewPayload): string | undefined {
  const text = event.data?.text;
  if (typeof text === 'string' && text.length) return text;
  if (event.summary) return event.summary;
  return undefined;
}

/** Map event stream kinds to short UI labels. */
export function statusLabel(kind: RuntimeEventKind, streaming = false): string {
  if (streaming) return 'Streaming';
  switch (kind) {
    case 'thinking':
      return 'Thinking';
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

export function applyBotEvent(
  prev: Record<string, BotRuntimeStatus>,
  event: EventNewPayload,
): Record<string, BotRuntimeStatus> {
  if (event.actor.kind !== 'bot') return prev;
  const next = { ...prev };
  const streamText = streamTextFromEvent(event);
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
    ...(streamText ? { streamText } : {}),
  };
  return next;
}
