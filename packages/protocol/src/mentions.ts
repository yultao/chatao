/**
 * Structured mention — NEVER rely on string-only `@name` parsing for routing or auto-act.
 * Display text may still include `@Name` for humans; machines use this array.
 *
 * Wake / persist recover only:
 * 1. Explicit `mentions[]` on the wire (authoritative)
 * 2. Optional redundant LLM annotations in text: `@Developer (id=… kind=bot)`
 *
 * Bare `@DisplayName` is NOT a wake signal. Senders (UI Composer, SDK/taobot
 * send helpers) resolve bare names against the local roster into `mentions[]`
 * *before* `message.send` via `enrichMentionsForSend` / `parseRosterMentions`.
 */
export type MentionKind = 'bot' | 'user' | 'room';

export interface MessageMention {
  /** Stable identity of the mentioned entity (bot id, user id, or room id). */
  id: string;
  kind: MentionKind;
  /** Optional display label at send time (may change; id is authoritative). */
  displayName?: string;
  /** Character offsets into the message text, if known (UTF-16 code units). */
  range?: {
    start: number;
    end: number;
  };
}

/** Minimal roster row for bare-@Name resolution (ActorRef-compatible). */
export interface MentionRosterMember {
  id: string;
  kind: MentionKind | string;
  displayName?: string;
}

/**
 * `@Name (id=… kind=bot|user|room)` — optional space before `(`.
 * Also accepts fullwidth `（…）` (common LLM output).
 * Name is display-only; id + kind are authoritative.
 */
const ANNOTATED_MENTION_RE =
  /@([^\s(@（]+)\s*[(（]\s*id=([^\s)）]+)\s+kind=(bot|user|room)\s*[)）]/gi;

/**
 * Extract bot ids that should auto-act for a message.
 * Public room delivery is separate: all room subscribers receive `message.new`;
 * only mentioned bots (and optionally the room's explicit listeners) auto-act.
 */
export function mentionedBotIds(mentions: readonly MessageMention[] | undefined): string[] {
  if (!mentions?.length) return [];
  const ids = new Set<string>();
  for (const m of mentions) {
    if (m.kind === 'bot' && m.id) ids.add(m.id);
  }
  return [...ids];
}

/**
 * Parse id/kind-annotated @mentions from message text.
 * Bare `@Name` (no annotation) is intentionally ignored here — senders must
 * put those into structured `mentions[]` via `enrichMentionsForSend`.
 */
export function parseAnnotatedMentions(text: string | undefined | null): MessageMention[] {
  if (!text) return [];
  const out: MessageMention[] = [];
  const re = new RegExp(ANNOTATED_MENTION_RE.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const displayName = match[1]!;
    const id = match[2]!;
    const kind = match[3]!.toLowerCase() as MentionKind;
    if (!id || (kind !== 'bot' && kind !== 'user' && kind !== 'room')) continue;
    out.push({
      id,
      kind,
      displayName,
      range: { start: match.index, end: match.index + match[0].length },
    });
  }
  return out;
}

function asMentionKind(kind: string): MentionKind | undefined {
  const k = kind.toLowerCase();
  if (k === 'bot' || k === 'user' || k === 'room') return k;
  return undefined;
}

/** True when `@Name` ends at a boundary (space, punct, or annotation paren). */
function mentionBoundaryAfter(text: string, after: number): boolean {
  if (after >= text.length) return true;
  // Include ASCII + fullwidth open-paren so annotated `@Name（id=…）` still
  // matches the bare-name span (mergeMentions dedupes with annotated parse).
  return /[\s,.!?;:)\]（(]/.test(text[after] ?? '');
}

function mentionBoundaryBefore(text: string, idx: number): boolean {
  if (idx === 0) return true;
  return /[\s([{"']/.test(text[idx - 1] ?? '');
}

/**
 * Resolve bare `@DisplayName` against a room roster (longest name first).
 * **Send-side only** — turn model `@Name` into structured `mentions[]` before
 * `message.send`. Do not use this as the peer-wake / server persist primary.
 */
export function parseRosterMentions(
  text: string | undefined | null,
  members: readonly MentionRosterMember[] | undefined | null,
): MessageMention[] {
  if (!text || !members?.length) return [];

  const sorted = [...members]
    .map((m) => {
      const kind = asMentionKind(String(m.kind));
      const label = (m.displayName ?? '').trim() || m.id;
      return kind && m.id && label ? { id: m.id, kind, label } : null;
    })
    .filter((m): m is { id: string; kind: MentionKind; label: string } => Boolean(m))
    .sort((a, b) => b.label.length - a.label.length);

  if (!sorted.length) return [];

  const out: MessageMention[] = [];
  const used = new Set<string>();

  for (const m of sorted) {
    const needle = `@${m.label}`;
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(needle, from);
      if (idx === -1) break;
      const after = idx + needle.length;
      if (mentionBoundaryBefore(text, idx) && mentionBoundaryAfter(text, after)) {
        const key = `${m.kind}:${m.id}:${idx}`;
        if (!used.has(key)) {
          used.add(key);
          out.push({
            id: m.id,
            kind: m.kind,
            displayName: m.label,
            range: { start: idx, end: after },
          });
        }
      }
      from = idx + 1;
    }
  }

  return out.sort(
    (a, b) => (a.range?.start ?? Number.MAX_SAFE_INTEGER) - (b.range?.start ?? Number.MAX_SAFE_INTEGER),
  );
}

/** Dedupe by kind+id; prefer entries that carry range / displayName. */
export function mergeMentions(
  ...lists: Array<readonly MessageMention[] | undefined>
): MessageMention[] {
  const byKey = new Map<string, MessageMention>();
  for (const list of lists) {
    if (!list?.length) continue;
    for (const m of list) {
      if (!m?.id || !m.kind) continue;
      const key = `${m.kind}:${m.id}`;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { ...m });
        continue;
      }
      const displayName = m.displayName ?? prev.displayName;
      // Prefer longer/annotated range when both exist.
      const range =
        m.range && prev.range
          ? m.range.end - m.range.start >= prev.range.end - prev.range.start
            ? m.range
            : prev.range
          : (m.range ?? prev.range);
      const merged: MessageMention = { id: m.id, kind: m.kind };
      if (displayName !== undefined) merged.displayName = displayName;
      if (range !== undefined) merged.range = range;
      byKey.set(key, merged);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => (a.range?.start ?? Number.MAX_SAFE_INTEGER) - (b.range?.start ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * Wake/persist mention recovery: explicit `mentions[]` + optional id/kind
 * annotations in `text`. Does **not** guess bare `@Name` from a roster.
 */
export function mentionsFromMessage(opts: {
  text?: string | null;
  mentions?: readonly MessageMention[] | undefined;
}): MessageMention[] {
  return mergeMentions(opts.mentions, parseAnnotatedMentions(opts.text));
}

/**
 * Sender-side enrich for `message.send`: structured mentions + annotated text
 * + bare `@DisplayName` resolved against the local room roster.
 * Call from UI / SDK / taobot **before** sending — peer wake then relies on
 * the resulting `mentions[]` (and optional annotations), not server roster guess.
 */
export function enrichMentionsForSend(opts: {
  text?: string | null;
  mentions?: readonly MessageMention[] | undefined;
  members?: readonly MentionRosterMember[] | undefined;
}): MessageMention[] {
  return mergeMentions(
    mentionsFromMessage({
      ...(opts.text !== undefined ? { text: opts.text } : {}),
      ...(opts.mentions !== undefined ? { mentions: opts.mentions } : {}),
    }),
    parseRosterMentions(opts.text, opts.members),
  );
}

function mergeRanges(
  ranges: readonly { start: number; end: number }[],
): { start: number; end: number }[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { start: number; end: number }[] = [];
  for (const range of sorted) {
    const prev = out[out.length - 1];
    if (!prev || range.start > prev.end) out.push({ start: range.start, end: range.end });
    else if (range.end > prev.end) prev.end = range.end;
  }
  return out;
}

/** Drop a leading "and" / "then" / comma that only introduced a removed @mention. */
function expandConnector(text: string, start: number): number {
  const prefix = text.slice(0, start);
  const match = prefix.match(/(?:[ \t]+(?:and|then)[ \t]*|[,;][ \t]*)$/i);
  if (!match || match.index === undefined) return start;
  return match.index;
}

function tidyStrippedMentions(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Send-side rewrite. Remove @mentions of roster bots whose display name is
 * not in `allowDisplayNames` (case-insensitive). An empty allow list removes
 * every bot @mention. Human mentions and non-roster text stay.
 *
 * Does **not** change `enrichMentionsForSend`. Fan-out rooms must not call
 * this. Chain uses it so a reply wakes only the immediate next bot, from
 * the one message the bot already sent — no second handoff post.
 *
 * A short disallowed trailer (the mention through the end of its line, when
 * no allowed @mention follows on that line) is removed with the token so
 * "… @Outline … @Compose …" does not keep a leftover Compose clause.
 */
export function stripDisallowedPeerMentions(
  text: string | undefined | null,
  members: readonly MentionRosterMember[] | undefined | null,
  allowDisplayNames: readonly string[],
): string {
  if (!text) return '';
  const allow = new Set(
    allowDisplayNames.map((name) => name.trim().toLowerCase()).filter((name) => name.length > 0),
  );
  const bots = (members ?? []).filter(
    (member) => String(member.kind).toLowerCase() === 'bot' && member.id,
  );
  const byId = new Map(bots.map((member) => [member.id, member]));

  type Span = { start: number; end: number; allowed: boolean };
  const spans: Span[] = [];
  const consider = (mention: MessageMention) => {
    if (mention.kind !== 'bot' || !mention.range) return;
    const member = byId.get(mention.id);
    const memberName = (member?.displayName ?? '').trim().toLowerCase();
    const mentionName = (mention.displayName ?? '').trim().toLowerCase();
    const allowed = member
      ? memberName.length > 0 && allow.has(memberName)
      : mentionName.length > 0 && allow.has(mentionName);
    spans.push({ start: mention.range.start, end: mention.range.end, allowed });
  };
  for (const mention of parseAnnotatedMentions(text)) consider(mention);
  for (const mention of parseRosterMentions(text, bots)) consider(mention);

  const disallowed = spans.filter((span) => !span.allowed);
  if (!disallowed.length) return text;

  const allowedSpans = spans.filter((span) => span.allowed);
  const removals: { start: number; end: number }[] = [];
  for (const range of mergeRanges(disallowed)) {
    const lineStart = text.lastIndexOf('\n', range.start - 1) + 1;
    const newlineAt = text.indexOf('\n', range.end);
    const lineEnd = newlineAt === -1 ? text.length : newlineAt;
    const allowedLater = allowedSpans.some(
      (span) => span.start >= range.end && span.start < lineEnd,
    );
    const tailLength = lineEnd - range.end;
    let start = range.start;
    let end = range.end;
    if (!allowedLater && tailLength <= 160) {
      end = lineEnd;
      const prefix = text.slice(lineStart, start);
      if (/^[\s\-–—]*$/.test(prefix)) {
        start = lineStart;
        if (end < text.length && text[end] === '\n') end += 1;
      } else {
        start = expandConnector(text, start);
      }
    } else {
      start = expandConnector(text, start);
    }
    removals.push({ start, end });
  }

  let out = '';
  let cursor = 0;
  for (const range of mergeRanges(removals)) {
    if (range.end <= cursor) continue;
    const start = Math.max(range.start, cursor);
    out += text.slice(cursor, start);
    cursor = range.end;
  }
  out += text.slice(cursor);
  return tidyStrippedMentions(out);
}
