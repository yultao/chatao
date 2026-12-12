import type { ActorAutoAct } from '@chatao/protocol';

/**
 * Bot auto-act copy. Reply policy lives on the bot, not the room.
 * English to match the rest of the client.
 */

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
    hint: 'Replies when @mentioned, or on one human follow-up without @.',
  },
  {
    value: 'always',
    label: 'Always',
    hint: 'Replies to human messages without @. Other bots only when @mentioned.',
  },
  {
    value: 'decide',
    label: 'Decide',
    hint: 'Wakes on human messages and on @ from other bots. The bot chooses whether to post. Duty chooses who it @mentions.',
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
