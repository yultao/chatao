/**
 * Structured mention — NEVER rely on string-only `@name` parsing for routing or auto-act.
 * Display text may still include `@Name` for humans; machines use this array.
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
