/**
 * Structured mention — NEVER rely on string-only `@name` parsing for routing or auto-act.
 * Display text may still include `@Name` for humans; machines use this array.
 *
 * Wake / persist recover only:
 * 1. Explicit `mentions[]` on the wire (authoritative)
 * 2. Optional redundant LLM annotations in text: `@Engineer (id=… kind=bot)`
 *
 * Bare `@DisplayName` is NOT a peer-wake signal. A bot sender must already
 * have put the target in `mentions[]` (`enrichMentionsForSend` /
 * `parseRosterMentions` on the way out). A human sender is different:
 * durable send resolves that human's bare `@Name` against the room roster
 * so the mentioned bot wakes.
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

/**
 * Scan text for roster matching. NFKC folds fullwidth `＠` and letters onto
 * ASCII, then case-fold. If folding would change the length, keep the
 * original so ranges still point at the stored text.
 */
function mentionScanText(text: string): { scan: string; folded: boolean } {
  const folded = text.normalize('NFKC').toLowerCase();
  const sameLength = folded.length === text.length;
  return { scan: sameLength ? folded : text, folded: sameLength };
}

function mentionScanLabel(label: string, scanIsFolded: boolean): string {
  if (!scanIsFolded) return label;
  const folded = label.normalize('NFKC').toLowerCase();
  return folded.length === label.length ? folded : label;
}

/**
 * `@Name` ends before another ASCII letter or digit, so `@Engineers` is not
 * `@Engineer`. Parentheses, CJK, and other punctuation are boundaries, which
 * keeps `@Name(id=…)` and `请@Name看一下` on the bare-name span.
 */
function mentionBoundaryAfter(text: string, after: number): boolean {
  if (after >= text.length) return true;
  return !/[A-Za-z0-9_]/.test(text[after] ?? '');
}

/** ASCII word characters stick to `@` (emails, identifiers). CJK and punctuation do not. */
function mentionBoundaryBefore(text: string, idx: number): boolean {
  if (idx === 0) return true;
  return !/[A-Za-z0-9_@]/.test(text[idx - 1] ?? '');
}

/**
 * Resolve bare `@DisplayName` against a room roster (longest name first).
 * Case-insensitive, and fullwidth `＠` counts as `@`.
 *
 * Senders call this before `message.send`. Peer persist must not: a bot's
 * bare `@Name` is not a wake. Human persist may: a person's `@Name` is.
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

  const { scan, folded: scanIsFolded } = mentionScanText(text);
  const out: MessageMention[] = [];
  const used = new Set<string>();

  for (const m of sorted) {
    const needle = `@${mentionScanLabel(m.label, scanIsFolded)}`;
    let from = 0;
    while (from < scan.length) {
      const idx = scan.indexOf(needle, from);
      if (idx === -1) break;
      const after = idx + needle.length;
      if (mentionBoundaryBefore(scan, idx) && mentionBoundaryAfter(scan, after)) {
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
