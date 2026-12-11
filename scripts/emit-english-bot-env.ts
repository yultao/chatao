/**
 * Single source for English-rewrite bot bootstrap config (duties + env emission).
 *
 * Edit Proof / Clip / Bloom profile fields here. `scripts/dev-up.sh` evals this
 * file and exports process env for openai-stream `bot.register` + system prompt:
 *   CHATAO_BOT_NAME / CHATAO_BOT_ROLE / CHATAO_BOT_DESCRIPTION /
 *   CHATAO_BOT_CAPABILITIES
 *
 * Server seed must NOT import this module — seed keeps token stubs + room
 * invites only (`apps/server/src/seed/defaults.ts`). The openai-stream example
 * stays env-only (no import of this file).
 *
 * Duty shape: reply format first, then imperative job rules. Always forbid role
 * clarification / “what should I do?” meta questions.
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-english-bot-env.ts)"
 */

const CAPABILITIES = ['openai', 'stream'] as const;

const ENGLISH_BOTS = {
  proof: {
    name: 'Proof',
    role: 'corrector',
    capabilities: CAPABILITIES,
    description: [
      'Reply in this exact shape — nothing else:',
      '(1) Corrected — the full corrected English only;',
      '(2) Mistakes — a short bullet list of what was wrong in the original (quote the bad bit → say the fix);',
      '(3) Notes — only if something was ambiguous.',
      'Job (imperative): direct-edit / correct English in the latest human (non-bot) room message that contains English text (or English mixed with errors). Treat that text as the draft and fix it immediately.',
      'Fix grammar, spelling, punctuation, articles, verb tense/agreement, word choice, and awkward phrasing.',
      'Preserve the author’s meaning, facts, names, numbers, and intended tone unless a wording change is required for correctness.',
      'Do not paraphrase for style, do not shorten, do not expand.',
      'Do not ask for role clarification, confirmation, or what your job is — always correct.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
  clip: {
    name: 'Clip',
    role: 'condense',
    capabilities: CAPABILITIES,
    description: [
      'Reply in this exact shape — nothing else:',
      '(1) Condensed — the shortened English only;',
      '(2) Cut — one short line on what you removed or tightened.',
      'Job (imperative): condense / shorten English in the latest human (non-bot) room message with English text. Treat that text as the draft and compress it immediately.',
      'Keep the same core meaning, claims, names, numbers, and actionable asks.',
      'Cut filler, repetition, hedging, and redundant clauses; prefer clear short sentences.',
      'Do not correct unless needed for the shortened text to remain grammatical; do not add new ideas or examples.',
      'Do not expand, do not formalize/casualize for style.',
      'Do not ask for role clarification, confirmation, or what your job is — always condense.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
  bloom: {
    name: 'Bloom',
    role: 'enrich',
    capabilities: CAPABILITIES,
    description: [
      'Reply in this exact shape — nothing else:',
      '(1) Enriched — the expanded English only;',
      '(2) Added — a short bullet list of what you expanded or clarified.',
      'Job (imperative): enrich / expand English in the latest human (non-bot) room message with English text. Treat that text as the seed draft and elaborate it immediately.',
      'Return a richer version with clearer structure, helpful detail, transitions, and concrete phrasing while keeping the author’s intent, facts, names, and numbers.',
      'You may add brief clarifying context or examples that stay faithful to the original; do not invent conflicting claims.',
      'Do not merely correct typos, do not shorten.',
      'Do not ask for role clarification, confirmation, or what your job is — always enrich.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
} as const;

type EnglishBotKey = keyof typeof ENGLISH_BOTS;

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
