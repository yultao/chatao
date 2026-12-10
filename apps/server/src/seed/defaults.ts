/**
 * Local-dev seed defaults.
 *
 * Deterministic bot tokens are intentionally fixed so README / copy-paste
 * env blocks work without UI provisioning. **Never use these in production** —
 * set `CHATAO_SEED=0` on hosted deployments and mint real tokens via the API/UI.
 *
 * Minimal catalog: admin + one English-rewrite room + three openai-stream bots.
 * Boot retires prior seed room/bot ids and leftover non-seed users (see
 * `RETIRED_LEGACY_USERNAMES`). A full wipe of `apps/server/data/chatao.sqlite`
 * (or a fresh `CHATAO_DB`) remains the nuclear reset path.
 */

import type { RoomAutoActPolicy } from '@chatao/protocol';

export const LOCAL_DEV_PASSWORD = '1234';

export const SEED_USERS = {
  admin: {
    id: 'user_seed_admin',
    username: 'admin',
    displayName: 'Admin',
    password: LOCAL_DEV_PASSWORD,
  },
} as const;

/** Stable public rooms — everyone can join; private rooms are typed for later. */
export const SEED_PUBLIC_ROOMS = {
  english: {
    id: 'room_seed_english',
    name: 'English',
    visibility: 'public' as const,
    /** Bots reply to humans without @mention (unless bot autoAct is never). Peer bots still need @ / continuity. */
    autoActPolicy: 'open' as RoomAutoActPolicy,
    /** Continuity on (reply-to / active interlocutor) for mention-mode rooms. */
    autoActContinuity: true,
  },
} as const;

/** @deprecated Prefer `SEED_PUBLIC_ROOMS.english` — kept for call-site compatibility. */
export const SEED_PUBLIC_ROOM = SEED_PUBLIC_ROOMS.english;

export type SeedRoomKey = keyof typeof SEED_PUBLIC_ROOMS;

export type SeedBotSpec = {
  id: string;
  tokenId: string;
  name: string;
  description: string;
  capabilities: readonly string[];
  /** Local-only. Do not use in production. */
  token: string;
  role: string;
  /** Which seeded public room(s) invite this bot as a member. */
  rooms: readonly SeedRoomKey[];
};

/**
 * Non-seed usernames removed on boot (owned rooms/bots + memberships).
 * Keeps `admin` and the English / Proof / Clip / Bloom catalog intact.
 */
export const RETIRED_LEGACY_USERNAMES = ['yultao'] as const;

/**
 * Prior seed rooms/bots. Removed on boot so upgrades do not leave duplicates.
 * Fresh DBs never see these. Prefer wiping `chatao.sqlite` for a full reset.
 */
export const RETIRED_SEED_ROOM_IDS = [
  'room_seed_inbox',
  'room_seed_dev',
  'room_seed_public_lobby',
  'room_seed_signal',
  'room_seed_forge',
  'room_seed_redink',
  'room_seed_glass',
] as const;

export const RETIRED_SEED_BOT_IDS = [
  'bot_seed_inbox_intake',
  'bot_seed_inbox_translator',
  'bot_seed_inbox_reply',
  'bot_seed_inbox_risk',
  'bot_seed_dev_architect',
  'bot_seed_dev_implementer',
  'bot_seed_dev_reviewer',
  'bot_seed_dev_tester',
  'bot_seed_taobot_echo',
  'bot_seed_taobot_claude_1',
  'bot_seed_taobot_cursor_1',
  'bot_seed_scout',
  'bot_seed_polyglot',
  'bot_seed_quill',
  'bot_seed_sentinel',
  'bot_seed_compass',
  'bot_seed_anvil',
  'bot_seed_lens',
  'bot_seed_probe',
  'bot_seed_atlas',
  'bot_seed_needle',
  'bot_seed_interrogator',
  'bot_seed_verifier',
  'bot_seed_alias',
  'bot_seed_starch',
  'bot_seed_soft',
  'bot_seed_prism',
] as const;

/**
 * Three English-rewrite openai-stream bots.
 * Descriptions are the standing duty — models should not need further instruction.
 */
export const SEED_BOTS = {
  // —— English (`room_seed_english`) — openai-stream ——
  proof: {
    id: 'bot_seed_proof',
    tokenId: 'tok_seed_proof',
    name: 'Proof',
    description: [
      'Direct edit / correct English.',
      'On every human (non-bot) room message that contains English text (or English mixed with errors), treat that text as the draft to fix.',
      'Fix grammar, spelling, punctuation, articles, verb tense/agreement, word choice, and awkward phrasing.',
      'Preserve the author’s meaning, facts, names, numbers, and intended tone unless a wording change is required for correctness.',
      'Reply in this exact shape:',
      '(1) Corrected — the full corrected English only;',
      '(2) Mistakes — a short bullet list of what was wrong in the original (quote the bad bit → say the fix);',
      '(3) Notes — only if something was ambiguous.',
      'Do not paraphrase for style, do not shorten, do not expand, and do not ask what to do — always correct.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
    capabilities: ['openai', 'stream'] as string[],
    token: 'chtb_local_dev_proof_do_not_use_in_prod',
    role: 'corrector',
    rooms: ['english'] as const,
  },
  clip: {
    id: 'bot_seed_clip',
    tokenId: 'tok_seed_clip',
    name: 'Clip',
    description: [
      'Condense / shorten English.',
      'On every human (non-bot) room message with English text, treat that text as the draft to compress.',
      'Return a shorter version that keeps the same core meaning, claims, names, numbers, and actionable asks.',
      'Cut filler, repetition, hedging, and redundant clauses; prefer clear short sentences.',
      'Do not correct unless needed for the shortened text to remain grammatical; do not add new ideas or examples.',
      'Reply with: (1) Condensed — the shortened English only; (2) Cut — one short line on what you removed or tightened.',
      'Do not expand, do not formalize/casualize for style, and do not ask what to do — always condense.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
    capabilities: ['openai', 'stream'] as string[],
    token: 'chtb_local_dev_clip_do_not_use_in_prod',
    role: 'condense',
    rooms: ['english'] as const,
  },
  bloom: {
    id: 'bot_seed_bloom',
    tokenId: 'tok_seed_bloom',
    name: 'Bloom',
    description: [
      'Enrich / expand English.',
      'On every human (non-bot) room message with English text, treat that text as the seed draft to elaborate.',
      'Return a richer version with clearer structure, helpful detail, transitions, and concrete phrasing while keeping the author’s intent, facts, names, and numbers.',
      'You may add brief clarifying context or examples that stay faithful to the original; do not invent conflicting claims.',
      'Reply with: (1) Enriched — the expanded English only; (2) Added — a short bullet list of what you expanded or clarified.',
      'Do not merely correct typos, do not shorten, and do not ask what to do — always enrich.',
      'Runtime skips peer bot messages unless you are @mentioned or continuity addresses you.',
    ].join(' '),
    capabilities: ['openai', 'stream'] as string[],
    token: 'chtb_local_dev_bloom_do_not_use_in_prod',
    role: 'enrich',
    rooms: ['english'] as const,
  },
} as const satisfies Record<string, SeedBotSpec>;
