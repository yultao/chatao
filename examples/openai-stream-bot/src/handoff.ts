/**
 * Chain sequential handoff.
 *
 * Duties carry one control line, `SEQUENTIAL_NEXT: <DisplayName|none>`.
 * The runtime strips that line before register / the model prompt, then
 * rewrites the model reply so `mentions[]` contains only the next peer.
 * One `message.send` per wake — a second handoff post is not part of the design.
 * English / Hub duties have no control line, so this stays off.
 */
import {
  stripDisallowedPeerMentions,
  type MentionRosterMember,
} from '@chatao/sdk';

const MARKER = /^[ \t]*SEQUENTIAL_NEXT:[ \t]*(.+?)[ \t]*$/m;

export type SequentialHandoff = {
  /** Empty means last stage: drop every peer @mention. */
  allowDisplayNames: readonly string[];
};

/** `null` when this bot is not in a sequential handoff room. */
export function parseSequentialHandoff(
  description: string | undefined | null,
): SequentialHandoff | null {
  if (!description) return null;
  const match = description.match(MARKER);
  const raw = match?.[1]?.trim();
  if (!raw) return null;
  const name = raw.split(/\s+/)[0];
  if (!name || /^none$/i.test(name)) return { allowDisplayNames: [] };
  return { allowDisplayNames: [name] };
}

/** Remove the control line so it is not registered or shown to the model. */
export function stripSequentialHandoffMarker(description: string): string {
  return description.replace(/^[ \t]*SEQUENTIAL_NEXT:[^\n]*\n?/gm, '').trim();
}

/**
 * One reply body. Closed think blocks are dropped first so @mentions inside
 * reasoning cannot wake a later stage. Disallowed peer @mentions are removed
 * before send, which is what stops both the skip-ahead wake and a later
 * stage echoing this bot back into a second post.
 */
export function prepareSequentialReply(opts: {
  text: string;
  members: readonly MentionRosterMember[] | undefined | null;
  allowDisplayNames: readonly string[];
}): string {
  const withoutThinking = opts.text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[ \t]*SEQUENTIAL_NEXT:[^\n]*\n?/gim, '');
  return stripDisallowedPeerMentions(
    withoutThinking,
    opts.members,
    opts.allowDisplayNames,
  ).trim();
}
