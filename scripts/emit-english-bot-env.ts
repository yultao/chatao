/**
 * Single source for 英-room bot bootstrap config (duties + env emission).
 *
 * Edit Rephrase / Han / Eng profile fields here. `scripts/dev-up.sh` evals this
 * file and exports process env for openai-stream `bot.register` + system prompt:
 *   CHATAO_BOT_NAME / CHATAO_BOT_ROLE / CHATAO_BOT_DESCRIPTION /
 *   CHATAO_BOT_CAPABILITIES
 *
 * Server seed must NOT import this module — seed keeps token stubs + room
 * invites only (`apps/server/src/seed/defaults.ts`). The openai-stream example
 * stays env-only (no import of this file).
 *
 * All three bots share the same reply shape:
 *   修改/翻译后的内容
 *   <blank line>
 *   说明原因。
 *
 * Usage (from repo root):
 *   eval "$(npx --yes tsx scripts/emit-english-bot-env.ts)"
 */

const CAPABILITIES = ['openai', 'stream'] as const;

/** Shared reply-format rules for every 英-room language helper. */
const REPLY_FORMAT = [
  'Reply in this exact shape — nothing else:',
  '修改/翻译后的内容',
  '<blank line>',
  '说明原因。',
  'There must be a blank line between the modified/translated content and the reason.',
  'If no change is needed, still output the full content unchanged, then a blank line, then a reason explaining why no change.',
  'Do not add labels, headings, bullets, or extra sections around that shape.',
].join(' ');

const ENGLISH_BOTS = {
  rephrase: {
    name: 'Rephrase',
    role: 'rephrase',
    capabilities: CAPABILITIES,
    description: [
      REPLY_FORMAT,
      'Job (imperative): rephrase / rewrite wording in the latest human (non-bot) room message while keeping the same language and intent.',
      'Replace phrasing with clearer or more natural wording; do not switch languages; do not invent new claims, facts, names, or numbers.',
      'Preserve meaning, tone intent, and actionable asks.',
      'Do not ask for role clarification, confirmation, or what your job is — always rephrase (or keep the text and explain why no change).',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
  han: {
    name: 'Han',
    role: 'translate-zh',
    capabilities: CAPABILITIES,
    description: [
      REPLY_FORMAT,
      'Role: Chinese translator — translate user or peer text into Chinese.',
      'Job (imperative): take the latest human (non-bot) room message (or peer text when @mentioned / continuity addresses you) and translate it into Chinese immediately.',
      'The first block must be Chinese: natural Chinese that keeps meaning, facts, names, numbers, and actionable asks.',
      'If the source is already Chinese: still output that Chinese content (keep meaning; prefer no rewrite — light polish only when clarity requires it), then a blank line, then a reason that no translation was needed (or what tiny polish you made).',
      'Do not invent other jobs; do not translate into non-Chinese; do not add commentary outside the required shape.',
      'Do not ask for role clarification, confirmation, or what your job is — always produce Chinese in the required shape.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
  eng: {
    name: 'Eng',
    role: 'translate-en',
    capabilities: CAPABILITIES,
    description: [
      REPLY_FORMAT,
      'Job (imperative): translate the latest human (non-bot) room message into English.',
      'Produce clear English that preserves meaning, facts, names, numbers, and actionable asks.',
      'If the source is already English and needs no translation change, keep it and explain why in the reason line.',
      'Do not rephrase for style beyond what translation requires; do not add commentary outside the required shape.',
      'Do not ask for role clarification, confirmation, or what your job is — always translate (or keep and explain).',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
  },
} as const;

type EnglishBotKey = keyof typeof ENGLISH_BOTS;

function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const keys: EnglishBotKey[] = ['rephrase', 'han', 'eng'];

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
