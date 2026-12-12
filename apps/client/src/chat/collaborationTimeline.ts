/**
 * Room collaboration waterfall — one row per actor, Jaeger-lite spans.
 *
 * Rules:
 * - Exactly one horizontal row per actor (human + each participating bot).
 * - A bot span is continuous work from wake (@) until that bot @-hands off
 *   to someone else, or finishes without a further @.
 * - On A @ B: A's open bar ends at A's message time; B's bar starts then;
 *   an edge A→B is recorded.
 * - At most one open span per bot — extra wakes while already open are
 *   absorbed (no overlapping bars). Same bot woken again later → new segment.
 * - Edges come from structured `mentions[]` bot ids, not bare `@Name`.
 */
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import { mentionedBotIds } from '@chatao/protocol';

export type CollabSegmentKind = 'root' | 'active' | 'pending';

export type CollabSegment = {
  /** Stable segment id. */
  id: string;
  kind: CollabSegmentKind;
  /** Short preview of closing / pending text. */
  label: string;
  /** Wake / receive time (ms). For roots, equals endMs. */
  startMs: number;
  /** Handoff or finish time (ms). For pending, equals timeline end. */
  endMs: number;
  /** Durable message that closed this segment (active/root). */
  messageId?: string;
  /** Parent durable message that carried the waking mention. */
  wakeMessageId?: string;
  /** Depth from chain root (human = 0). */
  depth: number;
};

export type CollabRow = {
  actorId: string;
  actor: Pick<ActorRef, 'id' | 'kind'> & { displayName: string };
  segments: CollabSegment[];
  firstStartMs: number;
  maxDepth: number;
};

export type CollabEdge = {
  id: string;
  fromActorId: string;
  toActorId: string;
  fromSegmentId: string;
  toSegmentId: string;
  /** Handoff time (caller message createdAt). */
  atMs: number;
  messageId: string;
};

export type CollabTimeline = {
  rows: CollabRow[];
  edges: CollabEdge[];
  tMin: number;
  tMax: number;
};

type OpenSeg = {
  id: string;
  startMs: number;
  wakeMessageId: string;
  depth: number;
  /** Bot has posted at least one durable message in this span. */
  replied: boolean;
  label: string;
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

function outboundBotIds(m: RoomMessage): string[] {
  return mentionedBotIds(m.mentions).filter((id) => id !== m.sender.id);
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

  const rowsByActor = new Map<string, CollabRow>();
  const openByBot = new Map<string, OpenSeg>();
  const edges: CollabEdge[] = [];
  const depthByMessageId = new Map<string, number>();
  const closedMessageIds = new Set<string>();
  let segSeq = 0;

  function nextSegId(prefix: string): string {
    segSeq += 1;
    return `${prefix}:${segSeq}`;
  }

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

  function ensureHumanRoot(m: RoomMessage): string {
    if (closedMessageIds.has(m.id)) return m.id;
    if (m.sender.kind === 'bot') return m.id;

    const start = messageTime(m);
    const row = ensureRow({
      id: m.sender.id,
      kind: m.sender.kind,
      displayName: actorName(m.sender),
    });
    pushSegment(row, {
      id: m.id,
      kind: 'root',
      label: previewText(m.text),
      startMs: start,
      endMs: start,
      messageId: m.id,
      depth: 0,
    });
    closedMessageIds.add(m.id);
    depthByMessageId.set(m.id, 0);
    return m.id;
  }

  /**
   * Close the caller's open bot segment at `atMs`, or create a point handoff
   * when the bot fans out without a prior open wake.
   */
  function closeCallerAt(
    m: RoomMessage,
    atMs: number,
    callerDepth: number,
  ): string {
    if (m.sender.kind !== 'bot') {
      return ensureHumanRoot(m);
    }

    const row = ensureRow({
      id: m.sender.id,
      kind: 'bot',
      displayName: actorName(m.sender),
    });
    const open = openByBot.get(m.sender.id);

    if (open) {
      const seg: CollabSegment = {
        id: open.id,
        kind: 'active',
        label: previewText(m.text) || open.label,
        startMs: open.startMs,
        endMs: Math.max(atMs, open.startMs),
        messageId: m.id,
        wakeMessageId: open.wakeMessageId,
        depth: open.depth,
      };
      pushSegment(row, seg);
      openByBot.delete(m.sender.id);
      closedMessageIds.add(m.id);
      depthByMessageId.set(m.id, open.depth);
      return open.id;
    }

    // Orphan handoff (no matched open wake): zero-width marker at handoff.
    const id = m.id;
    if (!closedMessageIds.has(id)) {
      pushSegment(row, {
        id,
        kind: 'active',
        label: previewText(m.text),
        startMs: atMs,
        endMs: atMs,
        messageId: m.id,
        depth: callerDepth,
      });
      closedMessageIds.add(id);
      depthByMessageId.set(m.id, callerDepth);
    }
    return id;
  }

  /**
   * Start (or absorb into) callee work at wake time. Returns the open/active
   * segment id used as the edge target.
   */
  function wakeBot(optsWake: {
    botId: string;
    displayName: string;
    wakeMessage: RoomMessage;
    atMs: number;
    parentDepth: number;
  }): string {
    const { botId, displayName, wakeMessage, atMs, parentDepth } = optsWake;
    ensureRow({ id: botId, kind: 'bot', displayName });

    const existing = openByBot.get(botId);
    if (existing) {
      // Already working — absorb; keep earliest start, no overlapping bar.
      return existing.id;
    }

    const depth = parentDepth + 1;
    const id = nextSegId(`seg:${botId}`);
    openByBot.set(botId, {
      id,
      startMs: atMs,
      wakeMessageId: wakeMessage.id,
      depth,
      replied: false,
      label: 'Waiting for reply…',
    });
    depthByMessageId.set(wakeMessage.id, parentDepth);
    return id;
  }

  function addEdge(edge: Omit<CollabEdge, 'id'> & { id?: string }): void {
    edges.push({
      id:
        edge.id ??
        `edge:${edge.messageId}:${edge.fromActorId}:${edge.toActorId}:${edge.toSegmentId}`,
      fromActorId: edge.fromActorId,
      toActorId: edge.toActorId,
      fromSegmentId: edge.fromSegmentId,
      toSegmentId: edge.toSegmentId,
      atMs: edge.atMs,
      messageId: edge.messageId,
    });
  }

  function registerHandoffs(m: RoomMessage, callerDepth: number): void {
    const botIds = outboundBotIds(m);
    if (!botIds.length) return;

    const atMs = messageTime(m);
    const fromSegmentId = closeCallerAt(m, atMs, callerDepth);
    const parentDepth =
      m.sender.kind === 'bot'
        ? (depthByMessageId.get(m.id) ?? callerDepth)
        : 0;

    for (const botId of botIds) {
      const mention = m.mentions?.find((x) => x.id === botId && x.kind === 'bot');
      const displayName = (mention?.displayName ?? '').trim() || botId;
      const toSegmentId = wakeBot({
        botId,
        displayName,
        wakeMessage: m,
        atMs,
        parentDepth,
      });
      addEdge({
        fromActorId: m.sender.id,
        toActorId: botId,
        fromSegmentId,
        toSegmentId,
        atMs,
        messageId: m.id,
      });
    }
  }

  for (const m of ordered) {
    const outbound = outboundBotIds(m);

    if (m.sender.kind === 'bot') {
      const open = openByBot.get(m.sender.id);
      if (open) {
        open.replied = true;
        open.label = previewText(m.text) || open.label;
        depthByMessageId.set(m.id, open.depth);

        if (outbound.length) {
          registerHandoffs(m, open.depth);
        } else {
          // Terminal finish — close continuous work, no further @.
          const end = messageTime(m);
          const row = ensureRow({
            id: m.sender.id,
            kind: 'bot',
            displayName: actorName(m.sender),
          });
          pushSegment(row, {
            id: open.id,
            kind: 'active',
            label: previewText(m.text) || open.label,
            startMs: open.startMs,
            endMs: Math.max(end, open.startMs),
            messageId: m.id,
            wakeMessageId: open.wakeMessageId,
            depth: open.depth,
          });
          openByBot.delete(m.sender.id);
          closedMessageIds.add(m.id);
        }
        continue;
      }

      // No open span: only chain-relevant if this message @-hands off.
      if (outbound.length) {
        registerHandoffs(m, 1);
      }
      continue;
    }

    // Human (or non-bot) message with structured bot @s.
    if (outbound.length) {
      registerHandoffs(m, 0);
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

  // Still-open spans → pending (or active-looking open) bars to now.
  for (const [botId, open] of openByBot) {
    const row = rowsByActor.get(botId);
    if (!row) continue;
    const end = Math.max(
      nowMs,
      open.startMs,
      tMax === Number.NEGATIVE_INFINITY ? open.startMs : tMax,
    );
    pushSegment(row, {
      id: open.id,
      kind: open.replied ? 'active' : 'pending',
      label: open.replied ? open.label : 'Waiting for reply…',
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

  edges.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));

  return { rows, edges, tMin, tMax };
}
