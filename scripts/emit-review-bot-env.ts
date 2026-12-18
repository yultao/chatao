/**
 * Specs display names for `scripts/start-all.sh`.
 * Room id stays `room_seed_review`. Display name is Specs.
 *
 * Role, duty, capabilities, and reply policy are seeded on the server
 * (`apps/server/src/seed/bot-profiles.ts`). This script does not export them.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-review-bot-env.ts)"
 */
import { SEED_BOT_PROFILES } from '../apps/server/src/seed/bot-profiles.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys = [
  ['REVIEW_READER', 'reviewReader'],
  ['GAPS', 'gaps'],
  ['CONFLICT', 'conflict'],
] as const;

for (const [prefix, key] of keys) {
  process.stdout.write(
    `${prefix}_NAME=${bashSingleQuote(SEED_BOT_PROFILES[key].name)}\n`,
  );
}
