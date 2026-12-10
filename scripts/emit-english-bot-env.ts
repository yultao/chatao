/**
 * Emit bash-safe KEY='value' lines for English seed bot duties/roles.
 * Used by scripts/dev-up.sh so bootstrap and seed share one text source.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-english-bot-env.ts)"
 */
import {
  ENGLISH_BOT_DUTIES,
  ENGLISH_BOT_ROLES,
  type EnglishBotKey,
} from '../apps/server/src/seed/english-bot-duties.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys: EnglishBotKey[] = ['proof', 'clip', 'bloom'];

for (const key of keys) {
  const prefix = key.toUpperCase();
  process.stdout.write(`${prefix}_ROLE=${bashSingleQuote(ENGLISH_BOT_ROLES[key])}\n`);
  process.stdout.write(`${prefix}_DESC=${bashSingleQuote(ENGLISH_BOT_DUTIES[key])}\n`);
}
