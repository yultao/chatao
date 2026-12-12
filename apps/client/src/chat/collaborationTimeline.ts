/**
 * Room collaboration waterfall — derive spans from durable messages only.
 *
 * v1 (coarse): wake/receive ≈ parent `createdAt`; reply ≈ bot message `createdAt`.
 * Parent edges come from structured `mentions[]` (bot ids), not bare `@Name`.
 */
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import { mentionedBotIds } from '@chatao/protocol';

export type CollabSpanKind = 'root' | 'reply' | 'pending';

export type CollabSpan = {
  /** Stable row id (message id, or `pending:<parentId>:<botId>`). */
  id: string;
  /** Parent span/message id; null for chain roots. */
  parentId: string | null;
  depth: number;
  kind: CollabSpanKind;
  actor: Pick<ActorRef, 'id' | 'kind'> & { displayName: string };
  /** Short preview of the message text (or pending label). */
  label: string;
  /** Wake / receive time (ms). For roots, equals endMs. */
  startMs: number;
  /** Reply send time (ms). For pending, equals timeline end (open bar). */
  endMs: number;
  /** Durable reply message when kind is `reply`. */
  messageId?: string;
  /** Parent durable message that carried the waking mention. */
  wakeMessageId?: string;
};

export type CollabTimeline = {
  spans: CollabSpan[];
  tMin: number;
  tMax: number;
};

type PendingWake = {
  parent: RoomMessage;
  botId: string;
  displayName: string;
};

function actorName(actor: ActorRef): string {
  return (actor.displayName ?? '').trim() || actor.id;
}

function previewText(text: string, max = 72): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one;
  return `${one.slice(0, max - 1)}…`;
}

function messageTime(m: RoomMessage): number {
  const t = new Date(m.createdAt).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * Match a bot reply to the best pending wake for that bot.
 * Prefer `replyToMessageId`, then same `correlationId`, else oldest wake.
 */
function takeWakeForReply(
  queue: PendingWake[],
  reply: RoomMessage,
): PendingWake | undefined {
  if (!queue.length) return undefined;

  if (reply.replyToMessageId) {
    const idx = queue.findIndex((w) => w.parent.id === reply.replyToMessageId);
    if (idx >= 0) return queue.splice(idx, 1)[0];
  }

  const replyCorr = reply.correlationId;
  if (replyCorr) {
    const idx = queue.findIndex(
      (w) => (w.parent.correlationId ?? w.parent.id) === replyCorr,
    );
    if (idx >= 0) return queue.splice(idx, 1)[0];
  }

  return queue.shift();
}

function depthOf(
  parentId: string | null,
  depthById: Map<string, number>,
): number {
  if (!parentId) return 0;
  return (depthById.get(parentId) ?? 0) + 1;
}

/**
 * Build a flat, depth-ordered span list for a room-level waterfall.
 *
 * Roots: human (or non-bot) messages that structured-mention at least one bot,
 * or any message that becomes a parent of a matched reply.
 * Replies: bot messages attributed to a prior mention wake.
 * Pending: wakes with no reply yet in the loaded history.
 */
export function buildCollaborationTimeline(
  messages: readonly RoomMessage[],
  opts?: { nowMs?: number },
): CollabTimeline {
  const ordered = [...messages].sort(
    (a, b) => messageTime(a) - messageTime(b) || a.id.localeCompare(b.id),
  );

  const pendingByBot = new Map<string, PendingWake[]>();
  const spans: CollabSpan[] = [];
  const depthById = new Map<string, number>();
  const rootIds = new Set<string>();
  const spanIds = new Set<string>();

  function ensureRoot(parent: RoomMessage): void {
    if (spanIds.has(parent.id)) return;
    const start = messageTime(parent);
    const name = actorName(parent.sender);
    spans.push({
      id: parent.id,
      parentId: null,
      depth: 0,
      kind: 'root',
      actor: {
        id: parent.sender.id,
        kind: parent.sender.kind,
        displayName: name,
      },
      label: previewText(parent.text),
      startMs: start,
      endMs: start,
      messageId: parent.id,
    });
    spanIds.add(parent.id);
    depthById.set(parent.id, 0);
    rootIds.add(parent.id);
  }

  function enqueueWakes(parent: RoomMessage): void {
    const botIds = mentionedBotIds(parent.mentions).filter(
      (id) => id !== parent.sender.id,
    );
    if (!botIds.length) return;

    // A message that wakes bots is a visible root if it isn't already a reply span.
    if (!spanIds.has(parent.id)) {
      ensureRoot(parent);
    }

    for (const botId of botIds) {
      const mention = parent.mentions?.find((m) => m.id === botId && m.kind === 'bot');
      const displayName = (mention?.displayName ?? '').trim() || botId;
      const queue = pendingByBot.get(botId) ?? [];
      queue.push({ parent, botId, displayName });
      pendingByBot.set(botId, queue);
    }
  }

  for (const m of ordered) {
    // Complete a wake before registering new peer wakes from this same message.
    if (m.sender.kind === 'bot') {
      const queue = pendingByBot.get(m.sender.id);
      if (queue?.length) {
        const wake = takeWakeForReply(queue, m);
        if (wake) {
          ensureRoot(wake.parent);
          const parentId = wake.parent.id;
          const depth = depthOf(parentId, depthById);
          const start = messageTime(wake.parent);
          const end = messageTime(m);
          spans.push({
            id: m.id,
            parentId,
            depth,
            kind: 'reply',
            actor: {
              id: m.sender.id,
              kind: 'bot',
              displayName: actorName(m.sender) || wake.displayName,
            },
            label: previewText(m.text),
            startMs: start,
            endMs: Math.max(end, start),
            messageId: m.id,
            wakeMessageId: parentId,
          });
          spanIds.add(m.id);
          depthById.set(m.id, depth);
        }
      }
    }

    enqueueWakes(m);
  }

  const nowMs = opts?.nowMs ?? Date.now();
  let tMin = Number.POSITIVE_INFINITY;
  let tMax = Number.NEGATIVE_INFINITY;

  for (const s of spans) {
    tMin = Math.min(tMin, s.startMs, s.endMs);
    tMax = Math.max(tMax, s.startMs, s.endMs);
  }

  // Open-ended bars for wakes still waiting on a reply in this history window.
  for (const [, queue] of pendingByBot) {
    for (const wake of queue) {
      ensureRoot(wake.parent);
      const parentId = wake.parent.id;
      const depth = depthOf(parentId, depthById);
      const start = messageTime(wake.parent);
      const end = Math.max(nowMs, start, tMax === Number.NEGATIVE_INFINITY ? start : tMax);
      const id = `pending:${parentId}:${wake.botId}`;
      spans.push({
        id,
        parentId,
        depth,
        kind: 'pending',
        actor: {
          id: wake.botId,
          kind: 'bot',
          displayName: wake.displayName,
        },
        label: 'Waiting for reply…',
        startMs: start,
        endMs: end,
        wakeMessageId: parentId,
      });
      spanIds.add(id);
      depthById.set(id, depth);
      tMin = Math.min(tMin, start);
      tMax = Math.max(tMax, end);
    }
  }

  if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) {
    const fallback = opts?.nowMs ?? Date.now();
    return { spans: [], tMin: fallback, tMax: fallback };
  }

  if (tMax <= tMin) tMax = tMin + 1;

  // Stable display order: time of start, then depth, then id.
  spans.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.depth - b.depth ||
      a.id.localeCompare(b.id),
  );

  return { spans, tMin, tMax };
}
