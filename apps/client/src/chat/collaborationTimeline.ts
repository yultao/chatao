/**
 * Room collaboration waterfall — derive a one-row-per-actor trace from
 * durable messages only.
 *
 * Rules:
 * - Human root starts the chain (marker).
 * - Each bot is exactly one row (multiple segments allowed on that row).
 * - When A structured-@s B, A's open segment ends at that handoff and B's
 *   segment starts; an edge A→B is recorded.
 * - Parent edges come from structured `mentions[]` (bot ids), not bare `@Name`.
 */
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import { mentionedBotIds } from '@chatao/protocol';

export type CollabSegmentKind = 'root' | 'active' | 'pending';

export type CollabSegment = {
  /** Stable segment id (message id, or `pending:<parentId>:<botId>`). */
  id: string;
  kind: CollabSegmentKind;
  /** Short preview of the closing / pending text. */
  label: string;
  /** Wake / receive time (ms). For roots, equals endMs. */
  startMs: number;
  /** Handoff or reply send time (ms). For pending, equals timeline end. */
  endMs: number;
  /** Durable message that closed this segment (active/root). */
  messageId?: string;
  /** Parent durable message that carried the waking mention. */
  wakeMessageId?: string;
  /** Depth from chain root (human = 0). */
  depth: number;
};

export type CollabRow = {
  /** Actor id — one row per actor. */
  actorId: string;
  actor: Pick<ActorRef, 'id' | 'kind'> & { displayName: string };
  /** Chronological segments on this row. */
  segments: CollabSegment[];
  /** Earliest segment start (for row ordering). */
  firstStartMs: number;
  /** Max depth among segments (for indent / waterfall order). */
  maxDepth: number;
};

export type CollabEdge = {
  id: string;
  /** Caller actor (row). */
  fromActorId: string;
  /** Callee actor (row). */
  toActorId: string;
  /** Segment that ends at the handoff. */
  fromSegmentId: string;
  /** Segment that starts at the handoff (may be pending). */
  toSegmentId: string;
  /** Handoff time (caller message createdAt). */
  atMs: number;
  /** Durable message that carried the @mention. */
  messageId: string;
};

export type CollabTimeline = {
  rows: CollabRow[];
  edges: CollabEdge[];
  tMin: number;
  tMax: number;
};

type PendingWake = {
  parent: RoomMessage;
  botId: string;
  displayName: string;
  /** Segment id of the caller's handoff segment (for edges). */
  fromSegmentId: string;
  fromActorId: string;
};

type OpenSeg = {
  segmentId: string;
  startMs: number;
  wakeMessageId: string;
  depth: number;
  /** True until the bot posts a durable reply that closes/extends it. */
  awaitingReply: boolean;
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

/**
 * Build a one-row-per-actor waterfall with handoff edges.
 */
export function buildCollaborationTimeline(
  messages: readonly RoomMessage[],
  opts?: { nowMs?: number },
): CollabTimeline {
  const ordered = [...messages].sort(
    (a, b) => messageTime(a) - messageTime(b) || a.id.localeCompare(b.id),
  );

  const pendingByBot = new Map<string, PendingWake[]>();
  const rowsByActor = new Map<string, CollabRow>();
  const openByBot = new Map<string, OpenSeg>();
  const edges: CollabEdge[] = [];
  const depthByMessageId = new Map<string, number>();
  /** Messages already represented as a root or closing segment. */
  const closedMessageIds = new Set<string>();

  function ensureRow(
    actor: Pick<ActorRef, 'id' | 'kind'> & { displayName: string },
  ): CollabRow {
    let row = rowsByActor.get(actor.id);
    if (!row) {
      row = {
        actorId: actor.id,
        actor,
        segments: [],
        firstStartMs: Number.POSITIVE_INFINITY,
        maxDepth: 0,
      };
      rowsByActor.set(actor.id, row);
    } else if (
      actor.displayName &&
      actor.displayName !== actor.id &&
      (!row.actor.displayName || row.actor.displayName === row.actor.id)
    ) {
      row.actor = { ...row.actor, displayName: actor.displayName };
    }
    return row;
  }

  function pushSegment(row: CollabRow, seg: CollabSegment): void {
    row.segments.push(seg);
    row.firstStartMs = Math.min(row.firstStartMs, seg.startMs);
    row.maxDepth = Math.max(row.maxDepth, seg.depth);
  }

  function ensureHumanRoot(parent: RoomMessage): string {
    if (closedMessageIds.has(parent.id)) {
      // Already a root segment id === message id.
      return parent.id;
    }
    // Bot parents are closed as active segments separately.
    if (parent.sender.kind === 'bot') {
      return parent.id;
    }
    const start = messageTime(parent);
    const name = actorName(parent.sender);
    const row = ensureRow({
      id: parent.sender.id,
      kind: parent.sender.kind,
      displayName: name,
    });
    const seg: CollabSegment = {
      id: parent.id,
      kind: 'root',
      label: previewText(parent.text),
      startMs: start,
      endMs: start,
      messageId: parent.id,
      depth: 0,
    };
    pushSegment(row, seg);
    closedMessageIds.add(parent.id);
    depthByMessageId.set(parent.id, 0);
    return parent.id;
  }

  /**
   * Close (or create) the caller's segment at `m`, then enqueue wakes + edges
   * for each mentioned bot.
   */
  function registerHandoffs(m: RoomMessage, callerDepth: number): void {
    const botIds = mentionedBotIds(m.mentions).filter(
      (id) => id !== m.sender.id,
    );
    if (!botIds.length) return;

    const atMs = messageTime(m);
    let fromSegmentId: string;

    if (m.sender.kind === 'bot') {
      const open = openByBot.get(m.sender.id);
      const row = ensureRow({
        id: m.sender.id,
        kind: 'bot',
        displayName: actorName(m.sender),
      });

      if (open) {
        // End open work at this handoff message.
        const seg: CollabSegment = {
          id: m.id,
          kind: 'active',
          label: previewText(m.text),
          startMs: open.startMs,
          endMs: Math.max(atMs, open.startMs),
          messageId: m.id,
          wakeMessageId: open.wakeMessageId,
          depth: open.depth,
        };
        pushSegment(row, seg);
        openByBot.delete(m.sender.id);
        fromSegmentId = m.id;
      } else if (!closedMessageIds.has(m.id)) {
        // Bot spoke / handed off without a matched wake — point segment.
        const seg: CollabSegment = {
          id: m.id,
          kind: 'active',
          label: previewText(m.text),
          startMs: atMs,
          endMs: atMs,
          messageId: m.id,
          depth: callerDepth,
        };
        pushSegment(row, seg);
        fromSegmentId = m.id;
      } else {
        fromSegmentId = m.id;
      }
      closedMessageIds.add(m.id);
      depthByMessageId.set(m.id, callerDepth);
    } else {
      fromSegmentId = ensureHumanRoot(m);
    }

    for (const botId of botIds) {
      const mention = m.mentions?.find((x) => x.id === botId && x.kind === 'bot');
      const displayName = (mention?.displayName ?? '').trim() || botId;
      // Pre-create callee row so edges have a destination even while pending.
      ensureRow({ id: botId, kind: 'bot', displayName });

      const queue = pendingByBot.get(botId) ?? [];
      queue.push({
        parent: m,
        botId,
        displayName,
        fromSegmentId,
        fromActorId: m.sender.id,
      });
      pendingByBot.set(botId, queue);
    }
  }

  for (const m of ordered) {
    let callerDepth = 0;

    // Complete a wake before registering new peer wakes from this same message.
    if (m.sender.kind === 'bot') {
      const queue = pendingByBot.get(m.sender.id);
      if (queue?.length) {
        const wake = takeWakeForReply(queue, m);
        if (wake) {
          if (wake.parent.sender.kind !== 'bot') {
            ensureHumanRoot(wake.parent);
          }
          const parentDepth =
            depthByMessageId.get(wake.parent.id) ??
            (wake.parent.sender.kind === 'bot' ? 1 : 0);
          const depth = parentDepth + 1;
          const start = messageTime(wake.parent);
          openByBot.set(m.sender.id, {
            segmentId: m.id,
            startMs: start,
            wakeMessageId: wake.parent.id,
            depth,
            awaitingReply: true,
          });
          depthByMessageId.set(m.id, depth);
          callerDepth = depth;

          // Edge from caller handoff → this reply segment (created on close
          // below, or immediately if this message has no outbound @).
          const outbound = mentionedBotIds(m.mentions).filter(
            (id) => id !== m.sender.id,
          );
          if (!outbound.length) {
            // Terminal reply: close segment now.
            const end = messageTime(m);
            const row = ensureRow({
              id: m.sender.id,
              kind: 'bot',
              displayName: actorName(m.sender) || wake.displayName,
            });
            const seg: CollabSegment = {
              id: m.id,
              kind: 'active',
              label: previewText(m.text),
              startMs: start,
              endMs: Math.max(end, start),
              messageId: m.id,
              wakeMessageId: wake.parent.id,
              depth,
            };
            pushSegment(row, seg);
            openByBot.delete(m.sender.id);
            closedMessageIds.add(m.id);

            edges.push({
              id: `edge:${wake.parent.id}:${m.sender.id}:${m.id}`,
              fromActorId: wake.fromActorId,
              toActorId: m.sender.id,
              fromSegmentId: wake.fromSegmentId,
              toSegmentId: m.id,
              atMs: messageTime(wake.parent),
              messageId: wake.parent.id,
            });
          } else {
            // Will close in registerHandoffs; still record the wake edge to
            // the segment that will be created with id === m.id.
            edges.push({
              id: `edge:${wake.parent.id}:${m.sender.id}:${m.id}`,
              fromActorId: wake.fromActorId,
              toActorId: m.sender.id,
              fromSegmentId: wake.fromSegmentId,
              toSegmentId: m.id,
              atMs: messageTime(wake.parent),
              messageId: wake.parent.id,
            });
          }
        }
      } else if (!mentionedBotIds(m.mentions).filter((id) => id !== m.sender.id).length) {
        // Unmatched bot chatter with no outbound @ — skip (not part of a chain).
      }
    }

    // Human/bot messages that @ bots open/extend the chain.
    const outboundIds = mentionedBotIds(m.mentions).filter(
      (id) => id !== m.sender.id,
    );
    if (outboundIds.length) {
      if (m.sender.kind !== 'bot') {
        callerDepth = 0;
      } else if (!depthByMessageId.has(m.id)) {
        // Bot handoff without a matched inbound wake.
        callerDepth = 1;
      } else {
        callerDepth = depthByMessageId.get(m.id) ?? 1;
      }
      registerHandoffs(m, callerDepth);
    }
  }

  const nowMs = opts?.nowMs ?? Date.now();
  let tMin = Number.POSITIVE_INFINITY;
  let tMax = Number.NEGATIVE_INFINITY;

  for (const row of rowsByActor.values()) {
    for (const s of row.segments) {
      tMin = Math.min(tMin, s.startMs, s.endMs);
      tMax = Math.max(tMax, s.startMs, s.endMs);
    }
  }

  // Pending wakes: open bars on callee rows; edges from caller.
  for (const [, queue] of pendingByBot) {
    for (const wake of queue) {
      if (wake.parent.sender.kind !== 'bot') {
        ensureHumanRoot(wake.parent);
      }
      const parentDepth =
        depthByMessageId.get(wake.parent.id) ??
        (wake.parent.sender.kind === 'bot' ? 1 : 0);
      const depth = parentDepth + 1;
      const start = messageTime(wake.parent);
      const end = Math.max(
        nowMs,
        start,
        tMax === Number.NEGATIVE_INFINITY ? start : tMax,
      );
      const id = `pending:${wake.parent.id}:${wake.botId}`;
      const row = ensureRow({
        id: wake.botId,
        kind: 'bot',
        displayName: wake.displayName,
      });
      const seg: CollabSegment = {
        id,
        kind: 'pending',
        label: 'Waiting for reply…',
        startMs: start,
        endMs: end,
        wakeMessageId: wake.parent.id,
        depth,
      };
      pushSegment(row, seg);
      depthByMessageId.set(id, depth);

      edges.push({
        id: `edge:${wake.parent.id}:${wake.botId}:${id}`,
        fromActorId: wake.fromActorId,
        toActorId: wake.botId,
        fromSegmentId: wake.fromSegmentId,
        toSegmentId: id,
        atMs: start,
        messageId: wake.parent.id,
      });

      tMin = Math.min(tMin, start);
      tMax = Math.max(tMax, end);
    }
  }

  // Drop open segments that never closed and never pending — shouldn't happen
  // for matched wakes that handed off; orphan opens with no durable close:
  for (const [botId, open] of openByBot) {
    // Still awaiting a closing message that never arrived in history — treat
    // as pending-style open bar from wake to now (no extra edge; wake edge
    // already recorded when the open was created only if reply existed).
    // These are bots that matched a wake but we somehow left them open without
    // a terminal or handoff message — should be rare. Materialize as pending.
    const row = rowsByActor.get(botId);
    if (!row) continue;
    if (row.segments.some((s) => s.wakeMessageId === open.wakeMessageId)) {
      continue;
    }
    const end = Math.max(nowMs, open.startMs);
    const id = `open:${open.wakeMessageId}:${botId}`;
    pushSegment(row, {
      id,
      kind: 'pending',
      label: 'Waiting for reply…',
      startMs: open.startMs,
      endMs: end,
      wakeMessageId: open.wakeMessageId,
      depth: open.depth,
    });
    tMin = Math.min(tMin, open.startMs);
    tMax = Math.max(tMax, end);
  }

  if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) {
    const fallback = opts?.nowMs ?? Date.now();
    return { rows: [], edges: [], tMin: fallback, tMax: fallback };
  }

  if (tMax <= tMin) tMax = tMin + 1;

  // Waterfall order: first activity time, then depth, then name.
  const rows = [...rowsByActor.values()].sort(
    (a, b) =>
      a.firstStartMs - b.firstStartMs ||
      a.maxDepth - b.maxDepth ||
      a.actor.displayName.localeCompare(b.actor.displayName) ||
      a.actorId.localeCompare(b.actorId),
  );

  for (const row of rows) {
    row.segments.sort(
      (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id),
    );
  }

  edges.sort(
    (a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id),
  );

  return { rows, edges, tMin, tMax };
}
