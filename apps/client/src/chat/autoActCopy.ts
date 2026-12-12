import type { ActorAutoAct, RoomAutoActPolicy } from '@chatao/protocol';

/**
 * Single source for auto-act UI copy (room policy + bot strategy).
 * English to match the rest of the client.
 */

export type RoomPolicyOption = {
  value: RoomAutoActPolicy;
  label: string;
  /** Short one-liner under the option / helper text. */
  hint: string;
};

/** Room `autoActPolicy` choices shown in Settings. */
export const ROOM_AUTO_ACT_POLICY_OPTIONS: RoomPolicyOption[] = [
  {
    value: 'default',
    label: 'Bots decide (default)',
    hint: 'Each bot uses its own auto-act strategy.',
  },
  {
    value: 'bots_decide',
    label: 'Bots decide',
    hint: 'Same as default — each bot decides for itself.',
  },
  {
    value: 'mention_only',
    label: 'Mention only',
    hint: 'Bots reply when @mentioned, plus one follow-up without @ if that setting is on.',
  },
  {
    value: 'open',
    label: 'Open',
    hint: 'Bots may reply to humans without @ (other bots still need @).',
  },
];

export const ROOM_AUTO_ACT_CONTINUITY = {
  label: 'One follow-up without @',
  hint: 'After you @ a bot, you can send one more message without @. Then @ again. If someone else talks in between, you need to @ again. Other bots only answer when @mentioned.',
} as const;

export type BotAutoActOption = {
  value: ActorAutoAct;
  label: string;
  hint: string;
};

/** Bot profile `autoAct` — read-only in the client. */
export const BOT_AUTO_ACT_OPTIONS: BotAutoActOption[] = [
  {
    value: 'mention',
    label: 'Mention',
    hint: 'Replies when @mentioned, or on one follow-up without @ when the room allows it.',
  },
  {
    value: 'always',
    label: 'Always',
    hint: 'Tries to reply to every human message (room policy can still narrow this).',
  },
];

const BOT_AUTO_ACT_BY_VALUE = Object.fromEntries(
  BOT_AUTO_ACT_OPTIONS.map((o) => [o.value, o]),
) as Record<ActorAutoAct, BotAutoActOption>;

/** Resolve display copy; unknown / missing → mention (server default). */
export function botAutoActCopy(autoAct: ActorAutoAct | undefined | null): BotAutoActOption {
  if (autoAct && autoAct in BOT_AUTO_ACT_BY_VALUE) {
    return BOT_AUTO_ACT_BY_VALUE[autoAct];
  }
  return BOT_AUTO_ACT_BY_VALUE.mention;
}

export function roomPolicyHint(policy: RoomAutoActPolicy): string {
  return (
    ROOM_AUTO_ACT_POLICY_OPTIONS.find((o) => o.value === policy)?.hint ?? ''
  );
}
