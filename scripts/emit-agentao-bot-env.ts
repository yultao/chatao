/**
 * Agentao display name for `scripts/start-all.sh`.
 *
 * Role, duty, capabilities, and reply policy are seeded on the server
 * (`apps/server/src/seed/bot-profiles.ts`). This script does not export them.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-agentao-bot-env.ts)"
 */
import { SEED_BOT_PROFILES } from '../apps/server/src/seed/bot-profiles.ts';

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

process.stdout.write(
  `AGENTAO_NAME=${bashSingleQuote(SEED_BOT_PROFILES.agentao.name)}\n`,
);
