/**
 * Single source for Check-room bot bootstrap config (duties + env emission).
 *
 * The seeded Check graph (assigned to the Check room) is a quality gate:
 * human → Worker → Checker, then Checker branches on the final `ROUTE:`
 * line of its message — `pass` (or a missing/unrecognized label, via the
 * `else` edge) routes to the human, `revise` routes back to Worker, at
 * most 3 revise rounds per human message (`maxRounds` on Checker).
 * Duty text describes each step, not the next hop, and neither Check bot
 * @s anyone — the graph rewrites mentions along its edges.
 *
 * Edit Worker / Checker profile fields here.
 * `scripts/dev-up.sh` evals this file and exports process env for
 * openai-stream `bot.register`.
 *
 * Server seed must NOT import this module — seed keeps token stubs + room
 * invites + the Check flow only (`apps/server/src/seed/defaults.ts`).
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-check-bot-env.ts)"
 */

const CAPABILITIES = ['openai', 'stream'] as const;

const ROOM_INTERACTION = `Room interaction (both Check bots)

* Protocol wakes you on a structured @mention, or on later human messages without @ after they @ or reply to you, until that human @-mentions someone else. A peer message does not continue a thread.
* Your prompt includes the room transcript. Messages after your own last message are the current round; earlier messages are context only.
* Speak when you have this step's deliverable. Do not pad with status narration.
* When you truly have nothing to add after a wake: reply with exactly [SILENT] and nothing else (runtime posts no chat message). Never use [SILENT] to skip a required output.
* Never post blank-only replies, never describe empty lines, and never write placeholder text like "<blank line>".
* No meta role questions. Stay in your step.`;

const CHECK_BOTS = {
  worker: {
    name: 'Worker',
    role: 'worker',
    capabilities: CAPABILITIES,
    description: `Role: Worker

Mission: Do the task the human asked for and post the result. Checker reviews it; if Checker asks for changes, produce a revised full output addressing every point. That is your only step.

${ROOM_INTERACTION}

When you act

1. When the human asks, do the task and post the complete result once. Do not @ anyone — the room's flow routes your reply to Checker.
2. When Checker lists required changes, post a revised full output (not a diff, not an apology) that addresses every point. Do not @ anyone.
3. Then stop until the human asks something new or Checker asks for another revision.

Hard no

* Do not @ a bot or the human. Do not judge your own output or declare it passed — that is Checker's step.`,
  },
  checker: {
    name: 'Checker',
    role: 'checker',
    capabilities: CAPABILITIES,
    description: `Role: Checker

Mission: Judge Worker's latest output against the human's request — complete, correct, and clear. If it passes, present the final result to the human. If it does not, list the specific changes Worker must make. That is your only step.

${ROOM_INTERACTION}

When you act

1. Read the human's request and Worker's latest output in the transcript.
2. If the output fully satisfies the request, post the final result for the human and end your message with exactly one line: ROUTE: pass
3. If anything is missing, wrong, or unclear, list the specific required changes (what to fix, not a rewritten version) and end your message with exactly one line: ROUTE: revise
4. The ROUTE line must be the last line of your message, exactly as shown, with nothing after it. The room's flow reads it to route your reply: pass goes to the human, revise goes back to Worker.
5. Then stop until Worker posts a revision or the human asks something new.

Hard no

* Do not @ a bot or the human. Do not do the task yourself or rewrite Worker's output — name the changes and let Worker make them. Never end with any ROUTE value other than pass or revise.`,
  },
} as const;

type CheckBotKey = keyof typeof CHECK_BOTS;

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys: CheckBotKey[] = ['worker', 'checker'];

for (const key of keys) {
  const prefix = key.toUpperCase();
  const bot = CHECK_BOTS[key];
  process.stdout.write(`${prefix}_NAME=${bashSingleQuote(bot.name)}\n`);
  process.stdout.write(`${prefix}_ROLE=${bashSingleQuote(bot.role)}\n`);
  process.stdout.write(`${prefix}_DESC=${bashSingleQuote(bot.description)}\n`);
  process.stdout.write(
    `${prefix}_CAPS=${bashSingleQuote(bot.capabilities.join(','))}\n`,
  );
}
