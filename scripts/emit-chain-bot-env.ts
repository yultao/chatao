/**
 * Chain display names for `scripts/start-all.sh`.
 *
 * Role, duty, capabilities, and reply policy are seeded on the server
 * (`apps/server/src/seed/bot-profiles.ts`). The Chain flow still lives in
 * the protocol package. This script does not export duty text.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-chain-bot-env.ts)"
 */
import { SEED_BOT_PROFILES } from '../apps/server/src/seed/bot-profiles.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys = ['brief', 'outline', 'compose', 'polish'] as const;

for (const key of keys) {
  const prefix = key.toUpperCase();
  process.stdout.write(
    `${prefix}_NAME=${bashSingleQuote(SEED_BOT_PROFILES[key].name)}\n`,
  );
}
