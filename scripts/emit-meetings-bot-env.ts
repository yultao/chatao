/**
 * Minutes bot display names for `scripts/start-all.sh`.
 *
 * Role, duty, capabilities, and reply policy are seeded on the server
 * (`apps/server/src/seed/bot-profiles.ts`). This script does not export them.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-meetings-bot-env.ts)"
 */
import { SEED_BOT_PROFILES } from '../apps/server/src/seed/bot-profiles.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys = [
  ['MEETING_READER', 'meetingReader'],
  ['INTERPRETER', 'interpreter'],
  ['REGISTRAR', 'registrar'],
  ['TRACKER', 'tracker'],
  ['INQUIRER', 'inquirer'],
  ['MINUTES_TRANSLATOR', 'minutesTranslator'],
] as const;

for (const [prefix, key] of keys) {
  process.stdout.write(
    `${prefix}_NAME=${bashSingleQuote(SEED_BOT_PROFILES[key].name)}\n`,
  );
}
