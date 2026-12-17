import type { ActorAutoAct, RoomAutoActPolicy } from '@chatao/protocol';

/**
 * Reply-policy copy. The room value is an override. The bot value is
 * `always` or `mention` only. English to match the rest of the client.
 */

export type RoomPolicyOption = {
  value: RoomAutoActPolicy;
  label: string;
  hint: string;
};

/** Room `autoActPolicy` choices shown in Settings. */
export const ROOM_AUTO_ACT_POLICY_OPTIONS: RoomPolicyOption[] = [
  {
    value: 'decide',
    label: 'Decide',
    hint: 'Do not override. Each bot uses its own always or mention setting.',
  },
  {
    value: 'always',
    label: 'Always',
    hint: 'Force every bot in this room to reply to human messages without @, unless the message @s someone else. A peer message still needs @.',
  },
  {
    value: 'mention',
    label: 'Mention',
    hint: 'Force every bot in this room down to mention-only. After a human @s a bot, later messages without @ keep following that bot until the human @s someone else.',
  },
];

export type BotAutoActOption = {
  value: ActorAutoAct;
  label: string;
  hint: string;
};

/** Bot profile `autoAct` (`always` | `mention`). */
export const BOT_AUTO_ACT_OPTIONS: BotAutoActOption[] = [
  {
    value: 'mention',
    label: 'Mention',
    hint: 'Replies when @mentioned, and keeps following that human\'s messages without @ until they @ someone else. A room set to always overrides this.',
  },
  {
    value: 'always',
    label: 'Always',
    hint: 'Replies to human messages without @, unless the message @s someone else. A room set to mention overrides this.',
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
  return ROOM_AUTO_ACT_POLICY_OPTIONS.find((o) => o.value === policy)?.hint ?? '';
}

/** Smart mode keeps the model's mentions. There is no flow on the room. */
export const SMART_MODE_HINT = 'Model mentions stand.';

/** Manual mode is one flow, and that flow forces mention. */
export const MANUAL_MODE_HINT =
  'This flow forces mention. Its graph rewrites mentions.';
