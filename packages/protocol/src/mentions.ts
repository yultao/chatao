/**
 * Structured mention — NEVER rely on string-only `@name` parsing for routing or auto-act.
 * Display text may still include `@Name` for humans; machines use this array.
 *
 * Exception: LLM replies often embed id/kind inline as
 * `@Developer (id=bot_seed_developer kind=bot)`. That annotation *is* structured
 * data in text form — parse it into MessageMention so peer @mentions can wake bots.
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
 * Bare `@Name` (no annotation) is intentionally ignored here — use roster scan
 * or autocomplete for that. Annotated form carries stable ids from the room roster.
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
      const range = m.range ?? prev.range;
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
 * Structured mentions plus any id/kind annotations embedded in `text`.
 * Use before persist / send / shouldAutoAct so peer @mentions wake bots.
 */
export function mentionsFromMessage(opts: {
  text?: string | null;
  mentions?: readonly MessageMention[] | undefined;
}): MessageMention[] {
  return mergeMentions(opts.mentions, parseAnnotatedMentions(opts.text));
}
