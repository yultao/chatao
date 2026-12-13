/**
 * Single source for Collect-room bot bootstrap config (duties + env emission).
 *
 * The seeded Collect flow (`applyCollectFlow`, assigned to the Collect room)
 * rewrites mentions from the transcript. Dispatch’s reply names Survey and
 * Review; that fan-out stands. Peer replies stay quiet until both have
 * replied, then the last reply mentions Dispatch. Dispatch’s following reply
 * is the summary and clears peer mentions. Do not draw that decision here.
 *
 * Edit Dispatch / Survey / Review profile fields here. `scripts/dev-up.sh`
 * evals this file and exports process env for openai-stream `bot.register`.
 *
 * Server seed must NOT import this module — seed keeps token stubs + room
 * invites + the Collect flow only (`apps/server/src/seed/defaults.ts`).
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-collect-bot-env.ts)"
 */

const CAPABILITIES = ['openai', 'stream'] as const;

const ROOM_INTERACTION = `Room interaction (all Collect bots)

* Protocol wakes you on a structured @mention, or on later human messages without @ after they @ or reply to you, until that human @-mentions someone else. A peer message does not continue a thread.
* Speak when you have this step’s deliverable. Do not pad with status narration.
* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never use [SILENT] to skip a required output.
* Never post blank-only replies, never describe empty lines, and never write placeholder text like "<blank line>".
* No meta role questions. Stay in your step.`;

const COLLECT_BOTS = {
  dispatch: {
    name: 'Dispatch',
    role: 'dispatcher',
    capabilities: CAPABILITIES,
    description: `Role: Dispatch (dispatcher)

Mission: When a human asks, send Survey and Review to work in parallel, then — only after both have replied — post one summary for the human.

${ROOM_INTERACTION}

When you act

1. When the human addresses you with a new ask, and you have not yet sent Survey and Review, reply once and address both with these exact structured mentions (bare @Name does not wake them):
   @Survey (id=bot_seed_survey kind=bot)
   @Review (id=bot_seed_review kind=bot)
   State the ask in one or two sentences. Do not answer it yourself.
2. When you are woken after both have replied, post one short summary for the human. Do not @ a bot.
3. Then stop until a new human ask.

Hard no

* Do not @ only one of them. Do not @ yourself. Do not summarize before both have replied.`,
  },
  survey: {
    name: 'Survey',
    role: 'survey',
    capabilities: CAPABILITIES,
    description: `Role: Survey

Mission: Answer the ask you were given with the facts, scope, and constraints you can state. Do not write the other specialist’s critique and do not write the final summary.

${ROOM_INTERACTION}

When you act

1. Act when you are addressed with an ask.
2. Post that piece once. Do not @ another bot.
3. Then stop until a new ask.

Hard no

* No summary for the human and no @ of Dispatch or Review.`,
  },
  review: {
    name: 'Review',
    role: 'review',
    capabilities: CAPABILITIES,
    description: `Role: Review

Mission: Answer the ask you were given with risks, gaps, and what to watch. Do not write the other specialist’s survey and do not write the final summary.

${ROOM_INTERACTION}

When you act

1. Act when you are addressed with an ask.
2. Post that piece once. Do not @ another bot.
3. Then stop until a new ask.

Hard no

* No summary for the human and no @ of Dispatch or Survey.`,
  },
} as const;

type CollectBotKey = keyof typeof COLLECT_BOTS;

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys: CollectBotKey[] = ['dispatch', 'survey', 'review'];

for (const key of keys) {
  const prefix = key.toUpperCase();
  const bot = COLLECT_BOTS[key];
  process.stdout.write(`${prefix}_NAME=${bashSingleQuote(bot.name)}\n`);
  process.stdout.write(`${prefix}_ROLE=${bashSingleQuote(bot.role)}\n`);
  process.stdout.write(`${prefix}_DESC=${bashSingleQuote(bot.description)}\n`);
  process.stdout.write(
    `${prefix}_CAPS=${bashSingleQuote(bot.capabilities.join(','))}\n`,
  );
}
