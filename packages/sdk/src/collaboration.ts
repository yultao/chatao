import type { ActorRef } from '@chatao/protocol';

export interface RosterFormatOptions {
  /** Include human members (default false — bots only for collaboration). */
  includeHumans?: boolean;
  /** Exclude this actor id (usually self). */
  excludeActorId?: string;
  /**
   * Include each peer's description body (default true).
   * Sequential rooms set false so one stage's handoff instructions are not
   * copied into every other stage's prompt.
   */
  includeDescriptions?: boolean;
  /** Replaces the default roster header. Unset keeps the fan-out wording. */
  preamble?: string;
}

/**
 * Default system-prompt fragment for AI-backed bots.
 * Overridable via `buildCollaborationSystemPrompt({ instruction })`.
 *
 * Locked collaboration rule: peer @ must be structured — paste the roster
 * token `@Name (id=… kind=bot)`. Bare `@Name` is not a peer-wake contract;
 * send helpers may still attach `mentions[]` from that text, but models must
 * not treat bare-@ roster matching as the protocol.
 */
export const DEFAULT_COLLABORATION_INSTRUCTION = [
  'You are a bot in a multi-agent Chatao chatroom.',
  'Other bots in this room have roles and descriptions listed in the room roster.',
  'COLLABORATION PROTOCOL (mandatory): To @ a peer bot you MUST use the structured roster token',
  'exactly as shown — `@Name (id=… kind=bot)` — so id + kind travel with the mention.',
  'Peer wake depends on structured `mentions[]` (id + kind, plus optional display name), not bare `@Name`.',
  'Do not use bare `@DisplayName` as the handoff form. Do not invent bots that are not in the roster.',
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
    const description =
      opts.includeDescriptions === false
        ? ''
        : ` description=${m.description?.trim() || '(no description)'}`;
    const caps =
      m.capabilities && m.capabilities.length
        ? ` capabilities=[${m.capabilities.join(', ')}]`
        : '';
    const runtime = m.runtime
      ? ` runtime=${m.runtime.implementation}${
          m.runtime.model ? ` model=${m.runtime.model}` : ''
        }${m.runtime.provider ? ` provider=${m.runtime.provider}` : ''}`
      : '';
    // Exact structured handoff token — id + kind required for peer wake.
    return `- @${name} (id=${m.id} kind=${m.kind}) role=${role}${description}${caps}${runtime}`;
  });

  const preamble =
    opts.preamble?.trim() ||
    'Room roster (peers you may @mention — copy the full `@Name (id=… kind=…)` token; bare @Name is not valid peer addressing):';

  return [preamble, ...lines].join('\n');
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
