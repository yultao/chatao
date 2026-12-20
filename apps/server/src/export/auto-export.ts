import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  exportSlug,
  mentionedBotIds,
  renderTimelineExportMarkdown,
  type RoomMessage,
  type TimelineExportEdge,
} from '@chatao/protocol';
import { config } from '../config.js';
import { listMessagesByCorrelation } from '../repos/messages.js';
import { getRoomById } from '../repos/rooms.js';
import { hub } from '../ws/hub.js';
import { classifySegment, type SegmentClassification } from './segment-classifier.js';

/**
 * Auto-export: every completed timeline segment (human ask → bot round,
 * keyed by correlation id) is written as Markdown under config.exportDir.
 *
 * Completion is quiescence: debounce (config.autoExportDebounceMs, env
 * CHATAO_AUTO_EXPORT_DEBOUNCE_MS, default 90s) after the segment's last
 * message/event AND no bot in-flight in the room. A new human root in
 * the room force-closes the previous segment immediately.
 *
 * Capture first: the file is written to <exportDir>/_inbox before the
 * classifier runs, so classification can never block or lose a segment.
 * A confident classification (>= 0.7) into an existing project folder
 * then moves it there; anything else stays in _inbox.
 *
 * The filename is deterministic per segment (date-time-room-<hash>), so
 * a late bot reply re-exports the same file, and stale copies in other
 * folders (classification changed, room renamed, server restarted) are
 * removed by hash-suffix scan. Raw messages verbatim, no summary.
 *
 * Pending debounce timers are in-memory: a server restart loses them,
 * but the next message in a segment re-arms export and the idempotent
 * filename prevents duplicates.
 */

export const AUTO_EXPORT_INBOX = '_inbox';
const CONFIDENCE_THRESHOLD = 0.7;

interface PendingSegment {
  roomId: string;
  correlationId: string;
  timer?: ReturnType<typeof setTimeout> | undefined;
  /** Serializes exports of this segment; set while an export runs. */
  exporting?: Promise<void> | undefined;
  /** A newer export was requested while one was running. */
  dirty?: boolean;
  /** Activity since the last completed export. Force-close skips clean segments. */
  needsExport?: boolean;
}

const pending = new Map<string, PendingSegment>();
/** roomId → correlation id of the latest human root segment. */
const currentByRoom = new Map<string, string>();

function segmentKey(roomId: string, correlationId: string): string {
  return `${roomId}\0${correlationId}`;
}

function roomAutoExportEnabled(roomId: string): boolean {
  const room = getRoomById(roomId);
  return Boolean(room?.autoExport);
}

function ensurePending(roomId: string, correlationId: string): PendingSegment {
  const key = segmentKey(roomId, correlationId);
  let seg = pending.get(key);
  if (!seg) {
    seg = { roomId, correlationId };
    pending.set(key, seg);
  }
  return seg;
}

/** (Re)arm the quiescence debounce for a segment. */
function touchSegment(roomId: string, correlationId: string): void {
  const seg = ensurePending(roomId, correlationId);
  seg.needsExport = true;
  if (seg.timer) clearTimeout(seg.timer);
  seg.timer = setTimeout(() => {
    seg.timer = undefined;
    if (!seg.needsExport) return;
    if (hub.hasInFlightInRoom(roomId)) {
      // A bot is still working in this room; wait for another quiet window.
      touchSegment(roomId, correlationId);
      return;
    }
    void exportSegment(seg);
  }, config.autoExportDebounceMs);
  seg.timer.unref?.();
}

/**
 * A durable message was stored (WS, HTTP, or flow system message).
 * Human roots open a segment and force-close the room's previous one;
 * bot/system messages extend their segment and reset its debounce.
 */
export function notifyDurableMessage(message: RoomMessage): void {
  const roomId = message.roomId;
  if (!roomAutoExportEnabled(roomId)) {
    cancelRoomSegments(roomId);
    return;
  }
  const correlationId = message.correlationId ?? message.id;

  if (message.sender.kind === 'user') {
    const previous = currentByRoom.get(roomId);
    currentByRoom.set(roomId, correlationId);
    if (previous && previous !== correlationId) {
      forceCloseSegment(roomId, previous);
    }
  }
  touchSegment(roomId, correlationId);
}

/**
 * A bot runtime event (thinking/tool/status/…) in a room: activity that
 * resets the segment's quiescence debounce. Events without a known
 * segment are ignored unless they carry a correlation id.
 */
export function notifyRoomEvent(roomId: string, correlationId?: string): void {
  if (!roomAutoExportEnabled(roomId)) return;
  const target = correlationId ?? currentByRoom.get(roomId);
  if (!target) return;
  touchSegment(roomId, target);
}

/** Export a segment now, regardless of debounce/in-flight (late replies re-export). */
function forceCloseSegment(roomId: string, correlationId: string): void {
  const seg = pending.get(segmentKey(roomId, correlationId));
  // Already exported with no activity since: do not re-export (and
  // re-classify) an old segment just because a new question arrived.
  if (!seg || (!seg.needsExport && !seg.exporting)) return;
  if (seg.timer) {
    clearTimeout(seg.timer);
    seg.timer = undefined;
  }
  void exportSegment(seg);
}

function cancelRoomSegments(roomId: string): void {
  for (const [key, seg] of pending) {
    if (seg.roomId !== roomId) continue;
    if (seg.timer) clearTimeout(seg.timer);
    pending.delete(key);
  }
  currentByRoom.delete(roomId);
}

/** Await all in-flight segment exports (shutdown / tests). */
export async function flushPendingAutoExports(): Promise<void> {
  const running = [...pending.values()]
    .map((seg) => seg.exporting)
    .filter((p): p is Promise<void> => Boolean(p));
  await Promise.allSettled(running);
}

function exportSegment(seg: PendingSegment): Promise<void> {
  if (seg.exporting) {
    seg.dirty = true;
    return seg.exporting;
  }
  seg.needsExport = false;
  const run = (async () => {
    try {
      await exportSegmentOnce(seg.roomId, seg.correlationId);
    } catch (err) {
      console.error(
        `[chatao-server] auto-export failed room=${seg.roomId} segment=${seg.correlationId}`,
        err,
      );
    }
  })();
  seg.exporting = run;
  void run.finally(() => {
    seg.exporting = undefined;
    if (seg.dirty) {
      seg.dirty = false;
      void exportSegment(seg);
    } else if (!seg.timer && !seg.needsExport) {
      // Clean and idle: drop the tracking entry. A late reply recreates it.
      const key = segmentKey(seg.roomId, seg.correlationId);
      if (pending.get(key) === seg) pending.delete(key);
    }
  });
  return run;
}

/** Deterministic per-segment filename: date-time-room-<8 hex hash>.md */
function segmentFilename(roomName: string, roomId: string, root: RoomMessage, correlationId: string): string {
  const d = new Date(root.createdAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}`;
  const hash = createHash('sha256')
    .update(`${roomId}\0${correlationId}`)
    .digest('hex')
    .slice(0, 8);
  return `${date}-${time}-${exportSlug(roomName, 24)}-${hash}.md`;
}

function segmentHash(filename: string): string {
  return filename.slice(-11, -3); // -<8 hex>.md
}

/** Existing project folders under exportDir (no _inbox, no dotfiles). */
function listProjectFolders(): string[] {
  try {
    return fs
      .readdirSync(config.exportDir, { withFileTypes: true })
      .filter(
        (e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== AUTO_EXPORT_INBOX,
      )
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * Remove other copies of this segment's file (same hash suffix) anywhere
 * under exportDir's top-level folders, so a re-export that lands in a
 * different folder never leaves a duplicate behind.
 */
function removeStaleCopies(filename: string, keepPath: string): void {
  const suffix = `-${segmentHash(filename)}.md`;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(config.exportDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(config.exportDir, entry.name);
    let files: string[];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(suffix)) continue;
      if (!/^\d{4}-\d{2}-\d{2}-\d{4}-.+-[0-9a-f]{8}\.md$/.test(file)) continue;
      const candidate = path.join(dir, file);
      if (candidate === keepPath) continue;
      try {
        fs.unlinkSync(candidate);
      } catch {
        // Best effort; a leftover copy is visible, not data loss.
      }
    }
  }
}

function previewText(text: string, max = 72): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one;
  return `${one.slice(0, max - 1)}…`;
}

/**
 * Handoff edges for the export graph, derived from structured mentions
 * plus always-policy replies (a bot answering without a waking mention
 * was woken by the human root). Mirrors the client's waterfall edge set
 * without its span layout.
 */
function deriveEdges(messages: readonly RoomMessage[]): TimelineExportEdge[] {
  const edges: TimelineExportEdge[] = [];
  const openBots = new Set<string>();
  const alwaysEdged = new Set<string>();
  let root: RoomMessage | undefined;

  for (const m of messages) {
    const outbound = mentionedBotIds(m.mentions).filter((id) => id !== m.sender.id);
    if (m.sender.kind === 'user' && !root) root = m;

    if (m.sender.kind === 'bot' && root && !openBots.has(m.sender.id)) {
      if (!alwaysEdged.has(m.sender.id)) {
        alwaysEdged.add(m.sender.id);
        edges.push({ fromActorId: root.sender.id, toActorId: m.sender.id, reason: 'always' });
      }
      openBots.add(m.sender.id);
    }
    if (outbound.length > 0) {
      openBots.delete(m.sender.id);
      for (const botId of outbound) {
        edges.push({ fromActorId: m.sender.id, toActorId: botId, reason: 'mention' });
        openBots.add(botId);
      }
    } else if (m.sender.kind === 'bot') {
      openBots.delete(m.sender.id);
    }
  }
  return edges;
}

function classificationFrontmatter(
  filedFolder: string,
  classification: SegmentClassification | null,
): string[] {
  if (!classification) return ['classification: null'];
  const lines = [
    'classification:',
    `  folder: ${filedFolder}`,
    `  confidence: ${classification.confidence}`,
    `  model: ${classification.model}`,
  ];
  if (classification.folder && classification.folder !== filedFolder) {
    lines.push(`  suggested: ${classification.folder}`);
  }
  if (classification.topic) {
    lines.push(`  topic: ${JSON.stringify(classification.topic)}`);
  }
  return lines;
}

async function exportSegmentOnce(roomId: string, correlationId: string): Promise<void> {
  const room = getRoomById(roomId);
  if (!room || !room.autoExport) return;

  const messages = listMessagesByCorrelation(roomId, correlationId);
  const root = messages.find((m) => m.sender.kind === 'user');
  if (!root) return; // Bot-only chain: not a human-ask segment.

  const filename = segmentFilename(room.name, roomId, root, correlationId);
  const nameById = new Map<string, string>();
  for (const m of messages) {
    const name = (m.sender.displayName ?? '').trim();
    if (name) nameById.set(m.sender.id, name);
    for (const mention of m.mentions ?? []) {
      const mentionName = (mention.displayName ?? '').trim();
      if (mentionName && !nameById.has(mention.id)) nameById.set(mention.id, mentionName);
    }
  }

  const render = (filedFolder: string, classification: SegmentClassification | null) =>
    renderTimelineExportMarkdown({
      roomName: room.name,
      label: previewText(root.text),
      startMs: new Date(root.createdAt).getTime(),
      timelineId: root.id,
      messages,
      edges: deriveEdges(messages),
      nameById,
      extraFrontmatter: [
        'auto: true',
        `segment: ${correlationId}`,
        ...classificationFrontmatter(filedFolder, classification),
      ],
    });

  // Capture first: _inbox write happens before any classifier call.
  const inboxDir = path.join(config.exportDir, AUTO_EXPORT_INBOX);
  fs.mkdirSync(inboxDir, { recursive: true });
  const inboxPath = path.join(inboxDir, filename);
  fs.writeFileSync(inboxPath, render(AUTO_EXPORT_INBOX, null), 'utf8');
  removeStaleCopies(filename, inboxPath);

  const folders = listProjectFolders();
  const firstBotReply = messages.find((m) => m.sender.kind === 'bot');
  const classification = await classifySegment({
    humanAsk: root.text,
    ...(firstBotReply ? { firstBotReply: firstBotReply.text } : {}),
    folders,
  });

  const filedFolder =
    classification?.folder && classification.confidence >= CONFIDENCE_THRESHOLD
      ? classification.folder
      : AUTO_EXPORT_INBOX;

  const targetDir = path.join(config.exportDir, filedFolder);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, filename);
  fs.writeFileSync(targetPath, render(filedFolder, classification), 'utf8');
  removeStaleCopies(filename, targetPath);

  console.log(
    `[chatao-server] auto-export room=${room.name} segment=${correlationId} -> ${targetPath}` +
      (classification
        ? ` (confidence ${classification.confidence} via ${classification.model})`
        : ' (unclassified)'),
  );
}
