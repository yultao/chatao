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
 *
 * Locked collaboration rule: when a duty does call for handing off to a
 * peer, the @ must be structured — paste the roster token
 * `@Name (id=… kind=bot)`. Bare `@Name` is not a peer-wake contract;
 * send helpers may still attach `mentions[]` from that text, but models must
 * not treat bare-@ roster matching as the protocol.
 *
 * Do not put a room's next hop in this instruction, and do not push the
 * model to @ peers: handoff is the room's assigned flow, applied on the
 * server before the message is stored, or the bot's own duty where no
 * flow routes it. Duty text stays what this step does.
 */
export const DEFAULT_COLLABORATION_INSTRUCTION = [
  'You are a bot in a multi-agent Chatao chatroom.',
  'Other bots in this room have roles and capabilities listed in the room roster.',
  'COLLABORATION PROTOCOL: Do not @ a peer bot unless your duty explicitly calls for a handoff;',
  'a room flow may route your reply for you. When your duty does call for one, use the structured',
  'roster token exactly as shown — `@Name (id=… kind=bot)` — so id + kind travel with the mention.',
  'Peer wake depends on structured `mentions[]` (id + kind, plus optional display name), not bare `@Name`.',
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
    // Peer duty (description) stays private to that bot; roster shows the
    // short form only — role + capabilities — so peers know who can do what
    // without echoing each other's full instructions.
    const caps =
      m.capabilities && m.capabilities.length
        ? ` capabilities=[${m.capabilities.join('; ')}]`
        : '';
    const runtime = m.runtime
      ? ` runtime=${m.runtime.implementation}${
          m.runtime.model ? ` model=${m.runtime.model}` : ''
        }${m.runtime.provider ? ` provider=${m.runtime.provider}` : ''}`
      : '';
    // Exact structured handoff token — id + kind required for peer wake.
    return `- @${name} (id=${m.id} kind=${m.kind}) role=${role}${caps}${runtime}`;
  });

  return [
    'Room roster (who else is here; @ a peer only when your duty calls for a handoff, and then copy the full `@Name (id=… kind=…)` token — bare @Name is not valid peer addressing):',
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
