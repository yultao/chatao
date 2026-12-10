import type { EventNewPayload, RuntimeEventKind } from '@chatao/protocol';

export type BotRuntimeStatus = {
  kind: RuntimeEventKind;
  summary?: string;
  updatedAt: string;
  taskId?: string;
};

/** Map event stream kinds to short UI labels. */
export function statusLabel(kind: RuntimeEventKind): string {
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
    default:
      return 'Working';
  }
}

export function isActiveKind(kind: RuntimeEventKind): boolean {
  return kind === 'thinking' || kind === 'tool_call' || kind === 'tool_result' || kind === 'status';
}

export function applyBotEvent(
  prev: Record<string, BotRuntimeStatus>,
  event: EventNewPayload,
): Record<string, BotRuntimeStatus> {
  if (event.actor.kind !== 'bot') return prev;
  const next = { ...prev };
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
  };
  return next;
}
