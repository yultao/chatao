/**
 * Emit bash-safe KEY='value' lines for English bot process config.
 * Used by scripts/dev-up.sh so bootstrap sets CHATAO_BOT_* from the scripts/
 * single source (scripts/english-bot-duties.ts), not server seed or examples.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-english-bot-env.ts)"
 */
import {
  ENGLISH_BOTS,
  type EnglishBotKey,
} from './english-bot-duties.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys: EnglishBotKey[] = ['proof', 'clip', 'bloom'];

for (const key of keys) {
  const prefix = key.toUpperCase();
  const bot = ENGLISH_BOTS[key];
  process.stdout.write(`${prefix}_NAME=${bashSingleQuote(bot.name)}\n`);
  process.stdout.write(`${prefix}_ROLE=${bashSingleQuote(bot.role)}\n`);
  process.stdout.write(`${prefix}_DESC=${bashSingleQuote(bot.description)}\n`);
  process.stdout.write(
    `${prefix}_CAPS=${bashSingleQuote(bot.capabilities.join(','))}\n`,
  );
}
