import type { MessageMention } from './mentions.js';
import { mentionsFromMessage, parseAnnotatedMentions } from './mentions.js';

/**
 * Ordered handoff for one room.
 *
 * A room may store an ordered list of bot ids (`botSequence`). Empty means
 * the room has no sequence, and model mentions stand.
 *
 * Applied when a bot message is accepted, before it is stored:
 * - Sender is on the sequence and is not last: mentions become exactly the
 *   next bot (one structured mention).
 * - Sender is the last step: peer (bot) mentions are cleared. User and room
 *   mentions stay.
 * - Sender is not on the sequence, or is not a bot: model mentions stay.
 *
 * This does not decide whether a bot replies. Duty text does not name the
 * next hop; the room sequence does.
 */

export interface RoomSequenceMember {
  id: string;
  kind: string;
  displayName?: string;
}

export interface ApplyRoomSequenceInput {
  sender: { id: string; kind: string };
  /** Ordered bot ids. Missing or empty = no sequence. */
  sequence?: readonly string[] | null;
  text: string;
  /** Model mentions already resolved for this send (structured + annotated). */
  mentions?: readonly MessageMention[];
  /** Roster used to label the next bot. */
  members?: readonly RoomSequenceMember[];
}

export interface ApplyRoomSequenceResult {
  text: string;
  mentions: MessageMention[];
  /** True when this sender's mentions were replaced or peer mentions cleared. */
  applied: boolean;
}

/** Drop blanks and duplicates. Order of first occurrence is kept. */
export function normalizeRoomBotSequence(raw: readonly unknown[] | null | undefined): string[] {
  if (!raw?.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Read a stored room sequence. Null, blank, and invalid JSON mean no sequence. */
export function parseStoredRoomBotSequence(raw: unknown): string[] {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw)) return normalizeRoomBotSequence(raw);
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? normalizeRoomBotSequence(parsed) : [];
  } catch {
    return [];
  }
}

function stripAnnotated(text: string, drop: (mention: MessageMention) => boolean): string {
  const ranges = parseAnnotatedMentions(text)
    .filter((mention) => mention.range && drop(mention))
    .map((mention) => mention.range!)
    .sort((a, b) => b.start - a.start);
  let out = text;
  for (const range of ranges) {
    if (range.start < 0 || range.end > out.length || range.start >= range.end) continue;
    out = out.slice(0, range.start) + out.slice(range.end);
  }
  return out;
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** `@Name` token the annotation parser accepts (no spaces or parentheses). */
function annotationLabel(id: string, displayName?: string): string {
  const name = displayName?.trim() ?? '';
  if (name && !/[\s(@（)）]/.test(name)) return name;
  return id;
}

function formatAnnotatedBotMention(id: string, displayName?: string): string {
  return `@${annotationLabel(id, displayName)} (id=${id} kind=bot)`;
}

function withoutRanges(mentions: readonly MessageMention[]): MessageMention[] {
  return mentions.map((mention) => {
    const copy: MessageMention = { id: mention.id, kind: mention.kind };
    if (mention.displayName !== undefined) copy.displayName = mention.displayName;
    return copy;
  });
}

/**
 * Replace model mentions with the room sequence's next hop, when this sender
 * is a bot on that sequence. Otherwise return the text and mentions unchanged.
 */
export function applyRoomSequence(input: ApplyRoomSequenceInput): ApplyRoomSequenceResult {
  const sequence = normalizeRoomBotSequence(input.sequence);
  const mentions = input.mentions ? [...input.mentions] : [];
  const unchanged = (): ApplyRoomSequenceResult => ({
    text: input.text,
    mentions,
    applied: false,
  });

  if (!sequence.length) return unchanged();
  if (input.sender.kind !== 'bot') return unchanged();
  const index = sequence.indexOf(input.sender.id);
  if (index < 0) return unchanged();

  if (index === sequence.length - 1) {
    const text = tidy(stripAnnotated(input.text, (mention) => mention.kind === 'bot'));
    const kept = withoutRanges(mentions.filter((mention) => mention.kind !== 'bot'));
    return {
      text,
      mentions: mentionsFromMessage({ text, mentions: kept }),
      applied: true,
    };
  }

  const nextId = sequence[index + 1]!;
  const member = input.members?.find((row) => row.id === nextId);
  const displayName = member?.displayName?.trim() || undefined;
  const token = formatAnnotatedBotMention(nextId, displayName);
  const body = tidy(stripAnnotated(input.text, () => true));
  const text = body ? `${body}\n\n${token}` : token;
  const start = text.length - token.length;
  const next: MessageMention = {
    id: nextId,
    kind: 'bot',
    range: { start, end: text.length },
  };
  if (displayName) next.displayName = displayName;
  return { text, mentions: [next], applied: true };
}
