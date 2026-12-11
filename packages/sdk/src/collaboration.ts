import type { ActorRef } from '@chatao/protocol';

export interface RosterFormatOptions {
  /** Include human members (default false — bots only for collaboration). */
  includeHumans?: boolean;
  /** Exclude this actor id (usually self). */
  excludeActorId?: string;
}

/**
 * Default system-prompt fragment for AI-backed bots.
 * Overridable via `buildCollaborationSystemPrompt({ instruction })`.
 */
export const DEFAULT_COLLABORATION_INSTRUCTION = [
  'You are a bot in a multi-agent Chatao chatroom.',
  'Other bots in this room have roles and descriptions listed in the room roster.',
  'When another bot’s duty fits the task better, @mention that bot using the roster name,',
  'preferably in annotated form `@Name (id=… kind=bot)` copied from the roster line',
  '(bare `@Name` also works when the name matches the roster).',
  'Do not invent bots that are not in the roster.',
  'Reply with a short public chat message unless a tool/runtime contract says otherwise.',
].join(' ');

/**
 * Format the local room roster for injection into an LLM system prompt.
 */
export function formatRoomRosterForPrompt(
  members: ActorRef[],
  opts: RosterFormatOptions = {},
): string {
  const includeHumans = opts.includeHumans === true;
  const rows = members.filter((m) => {
    if (opts.excludeActorId && m.id === opts.excludeActorId) return false;
    if (!includeHumans && m.kind !== 'bot') return false;
    return true;
  });

  if (!rows.length) {
    return 'Room roster: (no other bots currently known in this room)';
  }

  const lines = rows.map((m) => {
    const name = m.displayName ?? m.id;
    const role = m.role?.trim() || '(no role)';
    const description = m.description?.trim() || '(no description)';
    const caps =
      m.capabilities && m.capabilities.length
        ? ` capabilities=[${m.capabilities.join(', ')}]`
        : '';
    // Show the exact annotated handoff token bots should paste into chat.
    return `- @${name} (id=${m.id} kind=${m.kind}) role=${role} description=${description}${caps}`;
  });

  return [
    'Room roster (peers you may @mention — prefer the `@Name (id=… kind=…)` token):',
    ...lines,
  ].join('\n');
}

export interface CollaborationPromptInput {
  members: ActorRef[];
  /** Override the default collaboration instruction. */
  instruction?: string;
  /** Extra system text appended after roster (optional). */
  extra?: string;
  rosterOptions?: RosterFormatOptions;
}

/**
 * Build a system prompt: collaboration instruction + formatted roster (+ optional extra).
 */
export function buildCollaborationSystemPrompt(input: CollaborationPromptInput): string {
  const instruction = (input.instruction ?? DEFAULT_COLLABORATION_INSTRUCTION).trim();
  const roster = formatRoomRosterForPrompt(input.members, input.rosterOptions);
  const parts = [instruction, roster];
  if (input.extra?.trim()) parts.push(input.extra.trim());
  return parts.join('\n\n');
}
