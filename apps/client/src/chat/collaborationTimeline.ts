/**
 * Room collaboration waterfall — one row per actor, Jaeger-lite spans.
 *
 * Rules:
 * - Exactly one horizontal row per actor (human + each participating bot).
 * - A bot span is continuous work from wake (@) until that bot @-hands off
 *   to someone else, or finishes without a further @.
 * - On A @ B: A's open bar ends at A's message time; B's bar starts then;
 *   an edge A→B is recorded.
 * - One segment per turn, multiple bars per row: a wake while the bot is
 *   already working queues its own segment (the bot's turn queue runs it
 *   after the current turn), starting at max(wake time, previous segment
 *   end) — exact queued-turn start is not in the messages, so the previous
 *   reply's post time is the boundary. The edge from that @ targets the
 *   queued segment it caused. Bars never overlap and never merge, so each
 *   reply's end time stays visible (Salon parallel mentions). A queued
 *   segment carries wakeMs < startMs: wakeMs..startMs is time spent
 *   waiting in the turn queue, drawn as a distinct waiting portion on
 *   its own lane below the previous turn's bar. A queued wake whose turn
 *   has not posted yet shows as a pending bar.
 * - Edges come from structured `mentions[]` bot ids, not bare `@Name`.
 * - Always-policy rooms (e.g. Glass): the human never @s anyone, yet every
 *   always bot answers. A bot reply inside a window (human head → next
 *   human) with no waking mention is therefore shown as woken by the head:
 *   segment from the head's time, edge human → bot with reason 'always',
 *   depth 1. Repeat unwoken replies from the same bot in one window get
 *   follow-on segments starting where its previous segment ended (never
 *   overlapping, one 'always' edge per bot per window).
 *
 * The dialog does not plot a whole room on one clock. `listCollaborationWindows`
 * cuts the room at each human message so a long idle gap is a different
 * window, not empty axis.
 */
import type { ActorRef, RoomMessage } from '@chatao/protocol';
import {
  exportSlug,
  mentionedBotIds,
  renderTimelineExportMarkdown,
} from '@chatao/protocol';

export { exportSlug };

export type CollabSegmentKind = 'root' | 'active' | 'pending';

export type CollabSegment = {
  /** Stable segment id. */
  id: string;
  kind: CollabSegmentKind;
  /** Short preview of closing / pending text. */
  label: string;
  /** When the waking @ arrived (ms). Equals startMs unless queued. */
  wakeMs: number;
  /** Running start (ms): max(wakeMs, previous segment end). Roots: = endMs. */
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

export type CollabEdgeReason = 'mention' | 'always';

export type CollabEdge = {
  id: string;
  fromActorId: string;
  toActorId: string;
  fromSegmentId: string;
  toSegmentId: string;
  /** Handoff time (caller message createdAt). */
  atMs: number;
  messageId: string;
  /** 'mention' = structured @; 'always' = always-policy wake, no @. */
  reason: CollabEdgeReason;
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
  /** Wake (@) time; queued segments start at max(wakeMs, prev segment end). */
  wakeMs: number;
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
  const queuedByBot = new Map<string, OpenSeg[]>();
  const edges: CollabEdge[] = [];
  const depthByMessageId = new Map<string, number>();
  const closedMessageIds = new Set<string>();
  let segSeq = 0;
  // Current window head (latest human message) and bots already edged from
  // it, so always-policy replies attach to the head exactly once.
  let windowHead: RoomMessage | null = null;
  const headEdgeBots = new Set<string>();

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
    row.firstStartMs = Math.min(row.firstStartMs, seg.wakeMs);
    row.maxDepth = Math.max(row.maxDepth, seg.depth);
  }

  /** Previous turn posted: the next queued wake becomes the open segment. */
  function promoteQueued(botId: string, prevEndMs: number): void {
    const queue = queuedByBot.get(botId);
    const next = queue?.shift();
    if (!next) return;
    if (!queue!.length) queuedByBot.delete(botId);
    next.startMs = Math.max(next.wakeMs, prevEndMs);
    openByBot.set(botId, next);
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
      wakeMs: start,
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
        wakeMs: open.wakeMs,
        startMs: open.startMs,
        endMs: Math.max(atMs, open.startMs),
        messageId: m.id,
        wakeMessageId: open.wakeMessageId,
        depth: open.depth,
      };
      pushSegment(row, seg);
      openByBot.delete(m.sender.id);
      promoteQueued(m.sender.id, seg.endMs);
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
        wakeMs: atMs,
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
   * Start callee work at wake time, or queue a new segment behind the
   * bot's current turn. Returns the segment id used as the edge target —
   * for a busy bot, the queued segment this @ caused.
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

    const depth = parentDepth + 1;
    const id = nextSegId(`seg:${botId}`);
    const seg: OpenSeg = {
      id,
      startMs: atMs,
      wakeMs: atMs,
      wakeMessageId: wakeMessage.id,
      depth,
      replied: false,
      label: 'Waiting for reply…',
    };
    if (openByBot.has(botId)) {
      // Already working — this @ is a queued turn with its own segment,
      // starting when the previous turn posts (promoteQueued).
      const queue = queuedByBot.get(botId) ?? [];
      queue.push(seg);
      queuedByBot.set(botId, queue);
    } else {
      openByBot.set(botId, seg);
    }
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
      reason: edge.reason,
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
        reason: 'mention',
      });
      if (windowHead && m.id === windowHead.id) headEdgeBots.add(botId);
    }
  }

  /**
   * Always-policy wake: a bot replied in this window without any waking
   * mention. Open a span from the window head's time (or from where this
   * bot's previous segment in the window ended, so repeat replies never
   * overlap) and record the human → bot 'always' edge once per window.
   */
  function wakeAlwaysBot(m: RoomMessage): void {
    const head = windowHead!;
    const headMs = messageTime(head);
    const row = ensureRow({
      id: m.sender.id,
      kind: 'bot',
      displayName: actorName(m.sender),
    });
    const lastEnd = row.segments.reduce(
      (max, seg) => Math.max(max, seg.endMs),
      Number.NEGATIVE_INFINITY,
    );
    const startMs = Math.min(
      Math.max(headMs, Number.isFinite(lastEnd) ? lastEnd : headMs),
      messageTime(m),
    );
    const id = nextSegId(`seg:${m.sender.id}`);
    openByBot.set(m.sender.id, {
      id,
      startMs,
      // No @ arrived, so no queued-waiting portion: wake = running start.
      wakeMs: startMs,
      wakeMessageId: head.id,
      depth: 1,
      replied: false,
      label: 'Waiting for reply…',
    });
    const fromSegmentId = ensureHumanRoot(head);
    if (!headEdgeBots.has(m.sender.id)) {
      headEdgeBots.add(m.sender.id);
      addEdge({
        fromActorId: head.sender.id,
        toActorId: m.sender.id,
        fromSegmentId,
        toSegmentId: id,
        atMs: headMs,
        messageId: head.id,
        reason: 'always',
      });
    }
  }

  /** A bot with an open span posted: hand off on @, else terminal finish. */
  function closeOpenBot(m: RoomMessage, outbound: string[]): void {
    const open = openByBot.get(m.sender.id)!;
    open.replied = true;
    open.label = previewText(m.text) || open.label;
    depthByMessageId.set(m.id, open.depth);

    if (outbound.length) {
      registerHandoffs(m, open.depth);
      return;
    }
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
      wakeMs: open.wakeMs,
      startMs: open.startMs,
      endMs: Math.max(end, open.startMs),
      messageId: m.id,
      wakeMessageId: open.wakeMessageId,
      depth: open.depth,
    });
    openByBot.delete(m.sender.id);
    promoteQueued(m.sender.id, Math.max(end, open.startMs));
    closedMessageIds.add(m.id);
  }

  for (const m of ordered) {
    const outbound = outboundBotIds(m);

    if (m.sender.kind === 'bot') {
      if (openByBot.has(m.sender.id)) {
        closeOpenBot(m, outbound);
        continue;
      }

      // No open span. Inside a window this is an always-policy reply
      // (woken by the human head, no @): synthesize the wake from the
      // head, then close/hand off exactly like a mention-woken span.
      if (windowHead) {
        wakeAlwaysBot(m);
        closeOpenBot(m, outbound);
        continue;
      }

      // Before any human message: only chain-relevant if it @-hands off.
      if (outbound.length) {
        registerHandoffs(m, 1);
      }
      continue;
    }

    // Human message opens a new window. The root row is created lazily —
    // by a structured @ below, or by the first always-policy reply — so a
    // human message nobody answered still draws nothing.
    if (m.sender.kind === 'user') {
      windowHead = m;
      headEdgeBots.clear();
    }
    if (outbound.length) {
      registerHandoffs(m, 0);
    }
  }

  const nowMs = opts?.nowMs ?? Date.now();
  let tMin = Number.POSITIVE_INFINITY;
  let tMax = Number.NEGATIVE_INFINITY;

  for (const row of rowsByActor.values()) {
    for (const s of row.segments) {
      tMin = Math.min(tMin, s.wakeMs, s.startMs, s.endMs);
      tMax = Math.max(tMax, s.startMs, s.endMs);
    }
  }

  // Still-open and queued spans → pending bars to now. Queued segments
  // chain after the open one: each starts at max(its wake, previous end).
  const pendingBots = new Set([...openByBot.keys(), ...queuedByBot.keys()]);
  for (const botId of pendingBots) {
    const row = rowsByActor.get(botId);
    if (!row) continue;
    const chain = [
      ...(openByBot.has(botId) ? [openByBot.get(botId)!] : []),
      ...(queuedByBot.get(botId) ?? []),
    ];
    let prevEnd = Number.NEGATIVE_INFINITY;
    for (const open of chain) {
      const startMs = Math.max(open.startMs, open.wakeMs, prevEnd);
      const end = Math.max(
        nowMs,
        startMs,
        tMax === Number.NEGATIVE_INFINITY ? startMs : tMax,
      );
      pushSegment(row, {
        id: open.id,
        kind: open.replied ? 'active' : 'pending',
        label: open.replied ? open.label : 'Waiting for reply…',
        wakeMs: open.wakeMs,
        startMs,
        endMs: end,
        wakeMessageId: open.wakeMessageId,
        depth: open.depth,
      });
      prevEnd = end;
      tMin = Math.min(tMin, open.wakeMs, startMs);
      tMax = Math.max(tMax, end);
    }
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
      (a, b) => a.wakeMs - b.wakeMs || a.startMs - b.startMs || a.id.localeCompare(b.id),
    );
  }

  edges.sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));

  return { rows, edges, tMin, tMax };
}

/**
 * One plotted slice of a room.
 * Starts at a human message and includes every following message up to,
 * but not including, the next human message. The last slice includes
 * through the last message. Idle time after that message is not on the axis.
 */
export type CollabWindow = {
  /** Human message id. */
  id: string;
  messageId: string;
  senderName: string;
  /** Preview of the human message that opens the slice. */
  label: string;
  startMs: number;
  /** Time of the last message included in this slice. */
  endMs: number;
  messages: RoomMessage[];
};

function isHumanMessage(m: RoomMessage): boolean {
  return m.sender.kind === 'user';
}

/**
 * Split a room into human-started slices. Bot messages before the first
 * human message are not placed in a slice.
 */
export function listCollaborationWindows(
  messages: readonly RoomMessage[],
): CollabWindow[] {
  const ordered = [...messages].sort(
    (a, b) => messageTime(a) - messageTime(b) || a.id.localeCompare(b.id),
  );
  const humanIdx: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    if (isHumanMessage(ordered[i]!)) humanIdx.push(i);
  }

  return humanIdx.map((startIdx, n) => {
    const endIdx = n + 1 < humanIdx.length ? humanIdx[n + 1]! : ordered.length;
    const slice = ordered.slice(startIdx, endIdx);
    const head = slice[0]!;
    const tail = slice[slice.length - 1]!;
    return {
      id: head.id,
      messageId: head.id,
      senderName: actorName(head.sender),
      label: previewText(head.text),
      startMs: messageTime(head),
      endMs: messageTime(tail),
      messages: slice,
    };
  });
}

/**
 * Waterfall for one slice. Open spans stop at the slice's last message
 * so a bot that has not replied yet does not stretch the axis to wall time.
 */
export function timelineForWindow(window: CollabWindow): CollabTimeline {
  return buildCollaborationTimeline(window.messages, { nowMs: window.endMs });
}

/**
 * Where an edge's arrow touches each bar, in time. Both ends anchor at the
 * mention time (`edge.atMs`), clamped onto the respective segment: the
 * caller segment ends at the mention; a queued callee segment's waiting
 * portion begins at the mention (wakeMs), so the arrow lands there.
 * Guarantees toMs >= fromMs, so arrows never run backward in time.
 */
export function edgeAnchorMs(
  edge: Pick<CollabEdge, 'atMs'>,
  fromSeg: Pick<CollabSegment, 'startMs' | 'endMs'>,
  toSeg: Pick<CollabSegment, 'wakeMs' | 'startMs' | 'endMs'>,
): { fromMs: number; toMs: number } {
  const clamp = (ms: number, lo: number, hi: number) =>
    Math.min(Math.max(ms, lo), Math.max(hi, lo));
  const fromMs = clamp(edge.atMs, fromSeg.startMs, fromSeg.endMs);
  const toMs = Math.max(clamp(edge.atMs, toSeg.wakeMs, toSeg.endMs), fromMs);
  return { fromMs, toMs };
}

const ARROW_GAP = 1.5;
/** Near-simultaneous handoff: draw a straight drop instead of an elbow. */
const ARROW_ALIGN_PX = 8;

function fmtCoord(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/**
 * Light orthogonal connector from the end of a parent span to the start
 * of a child span. Leaves the parent bar, drops (or rises) toward the
 * child, then crosses into the child's start. The path stays off the
 * child bar when that span has already started.
 */
export type HandoffArrow = {
  path: string;
  /** Arrowhead tip, at the end of the path's final leg. */
  tipX: number;
  tipY: number;
  /** Unit direction of the final leg (axis-aligned). */
  dirX: number;
  dirY: number;
};

export function handoffArrow(args: {
  fromEndX: number;
  fromY: number;
  toStartX: number;
  toY: number;
  barH: number;
}): HandoffArrow {
  const { fromEndX, fromY, toStartX, toY, barH } = args;
  const dir = toY >= fromY ? 1 : -1;
  const yLeave = fromY + dir * (barH / 2 + ARROW_GAP);
  const yEdge = toY - dir * (barH / 2 + ARROW_GAP);
  const yTip = toY - dir * (barH / 2);
  const x1 = fromEndX;
  const x2 = toStartX;
  const p = (x: number, y: number) => `${fmtCoord(x)} ${fmtCoord(y)}`;

  if (Math.abs(toY - fromY) < 1) {
    return {
      path: `M ${p(x1, fromY)} L ${p(x2, toY)}`,
      tipX: x2,
      tipY: toY,
      dirX: x2 >= x1 ? 1 : -1,
      dirY: 0,
    };
  }

  // Simultaneous handoff: a straight drop or rise between the bars.
  if (Math.abs(x2 - x1) <= ARROW_ALIGN_PX) {
    return {
      path: `M ${p(x1, yLeave)} L ${p(x1, yEdge)}`,
      tipX: x1,
      tipY: yEdge,
      dirX: 0,
      dirY: dir,
    };
  }

  // Child starts after the parent ends: down from the parent end, then
  // across into the left edge of the child span.
  if (x2 > x1) {
    return {
      path: `M ${p(x1, yLeave)} L ${p(x1, toY)} L ${p(x2, toY)}`,
      tipX: x2,
      tipY: toY,
      dirX: 1,
      dirY: 0,
    };
  }

  // Parent ends after the child span started. Keep the long run in the
  // gutter beside the bar, then a short arrow into the start.
  return {
    path: `M ${p(x1, yLeave)} L ${p(x1, yEdge)} L ${p(x2, yEdge)} L ${p(x2, yTip)}`,
    tipX: x2,
    tipY: yTip,
    dirX: 0,
    dirY: dir,
  };
}

export function handoffArrowPath(args: {
  fromEndX: number;
  fromY: number;
  toStartX: number;
  toY: number;
  barH: number;
}): string {
  return handoffArrow(args).path;
}

/**
 * Auto filename: date-time-room-topic, e.g.
 * 2026-12-18-1032-minutes-方案A评审.md
 * Topic comes from the human message that opened the segment.
 */
export function suggestedExportFilename(roomName: string, window: CollabWindow): string {
  const d = new Date(window.startMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${date}-${time}-${exportSlug(roomName, 24)}-${exportSlug(window.label)}.md`;
}

/**
 * One collaboration segment as Markdown: frontmatter, handoff graph
 * (mermaid), then original messages verbatim. No summarization.
 */
export function timelineExportMarkdown(roomName: string, window: CollabWindow): string {
  const timeline = timelineForWindow(window);
  const nameById = new Map(timeline.rows.map((r) => [r.actorId, r.actor.displayName]));
  return renderTimelineExportMarkdown({
    roomName,
    label: window.label,
    startMs: window.startMs,
    timelineId: window.id,
    messages: window.messages,
    edges: timeline.edges,
    nameById,
  });
}
