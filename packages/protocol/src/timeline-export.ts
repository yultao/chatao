/**
 * Shared timeline-segment Markdown rendering.
 *
 * The client manual export and the server auto-export both render one
 * collaboration segment (human ask → bot round) through this function so
 * the two files have the same shape: frontmatter, handoff graph
 * (mermaid), then original messages verbatim. No summarization.
 *
 * Callers supply the handoff edges: the client derives them from its
 * waterfall computation, the server from message mentions / always-policy
 * replies. `extraFrontmatter` lines are inserted before the closing
 * `---` (auto-export adds segment/classification fields there; manual
 * export passes none and its output is unchanged).
 */
import type { RoomMessage } from './payloads.js';

export interface TimelineExportEdge {
  fromActorId: string;
  toActorId: string;
  /** 'mention' = structured @; 'always' = always-policy wake, no @. */
  reason: 'mention' | 'always';
}

export interface TimelineExportInput {
  roomName: string;
  /** Short preview of the human message that opened the segment. */
  label: string;
  /** Segment start (human root) time, ms since epoch. */
  startMs: number;
  /** Timeline id written to frontmatter (human root message id). */
  timelineId: string;
  messages: readonly RoomMessage[];
  edges: readonly TimelineExportEdge[];
  /** Actor id → display name, for graph node labels. */
  nameById: ReadonlyMap<string, string>;
  /** Extra frontmatter lines, inserted before the closing `---`. */
  extraFrontmatter?: readonly string[];
}

/** Filesystem-safe slug, keeping CJK. Spaces and punctuation become '-'. */
export function exportSlug(text: string, max = 40): string {
  const slug = text
    .trim()
    .replace(/[\s/\\:*?"<>|#%&{}$!'@+=`~^]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, max)
    .replace(/-$/, '');
  return slug || 'timeline';
}

export function renderTimelineExportMarkdown(input: TimelineExportInput): string {
  const { roomName, label, startMs, timelineId, messages, edges, nameById } = input;
  const lines: string[] = [
    '---',
    `room: ${roomName}`,
    `date: ${new Date(startMs).toISOString()}`,
    `timeline: ${timelineId}`,
    `messages: ${messages.length}`,
    ...(input.extraFrontmatter ?? []),
    '---',
    '',
    `# ${roomName} · ${label || 'Timeline'}`,
    '',
  ];
  if (edges.length > 0) {
    lines.push('```mermaid', 'graph LR');
    const seen = new Set<string>();
    for (const e of edges) {
      const from = nameById.get(e.fromActorId) ?? e.fromActorId;
      const to = nameById.get(e.toActorId) ?? e.toActorId;
      const key = `${from}->${to}:${e.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const arrow = e.reason === 'always' ? '-->|always|' : '-->';
      lines.push(`  ${exportSlug(from, 24)}["${from}"] ${arrow} ${exportSlug(to, 24)}["${to}"]`);
    }
    lines.push('```', '');
  }
  for (const m of messages) {
    const who = (m.sender.displayName ?? '').trim() || m.sender.id;
    lines.push(`## ${who} · ${m.createdAt} · ${m.id}`, '', m.text, '');
  }
  return lines.join('\n');
}
