/**
 * Local-dev seed defaults.
 *
 * Deterministic bot tokens are intentionally fixed so README / copy-paste
 * env blocks work without UI provisioning. **Never use these in production** —
 * set `CHATAO_SEED=0` on hosted deployments and mint real tokens via the API/UI.
 *
 * Minimal catalog: admin + guest + 英 + 研 + 文 rooms + bot **token stubs**
 * invited into those rooms. Bot behavioral config (name / role / description /
 * capabilities / autoAct) is NOT seeded — the bot process sets it on
 * `bot.register` via env from `scripts/dev-up.sh` / emit-*-bot-env.ts
 * (英 → openai-stream; 研 → claude-code; 文 → cursor-agent).
 *
 * Boot retires prior seed room/bot ids and leftover non-seed users (see
 * `RETIRED_LEGACY_USERNAMES`). A full wipe of `apps/server/data/chatao.sqlite`
 * (or a fresh `CHATAO_DB`) remains the nuclear reset path.
 */

import type { RoomAutoActPolicy } from '@chatao/protocol';
import type { UserRole } from '../repos/users.js';

/** Shared local-dev password for seeded humans (admin + guest). */
export const LOCAL_DEV_PASSWORD = '1234';

export const SEED_USERS = {
  admin: {
    id: 'user_seed_admin',
    username: 'admin',
    displayName: 'Admin',
    password: LOCAL_DEV_PASSWORD,
    role: 'admin' as UserRole,
  },
  guest: {
    id: 'user_seed_guest',
    username: 'guest',
    displayName: 'Guest',
    password: LOCAL_DEV_PASSWORD,
    role: 'user' as UserRole,
  },
} as const;

/** Stable public rooms — everyone can join; private rooms are typed for ACL. */
export const SEED_PUBLIC_ROOMS = {
  /** OpenAI language helpers (Grammar / Concise / Enrich / Rephrase / Han / Eng). */
  english: {
    id: 'room_seed_english',
    name: '英',
    visibility: 'public' as const,
    /** Bots reply to humans without @mention. Peer bots still need @. */
    autoActPolicy: 'open' as RoomAutoActPolicy,
    /** Continuity on (reply-to / active interlocutor) for mention-mode rooms. */
    autoActContinuity: true,
  },
  /** Design → implement → test handoffs via @mention (human continuity on). */
  devTeam: {
    id: 'room_seed_dev_team',
    name: '研',
    visibility: 'public' as const,
    autoActPolicy: 'mention_only' as RoomAutoActPolicy,
    autoActContinuity: true,
  },
  /** Read → analyze → question handoffs via @mention (human continuity on). */
  docAnalysis: {
    id: 'room_seed_doc_analysis',
    name: '文',
    visibility: 'public' as const,
    autoActPolicy: 'mention_only' as RoomAutoActPolicy,
    autoActContinuity: true,
  },
} as const;

/** @deprecated Prefer `SEED_PUBLIC_ROOMS.english` — kept for call-site compatibility. */
export const SEED_PUBLIC_ROOM = SEED_PUBLIC_ROOMS.english;

export type SeedRoomKey = keyof typeof SEED_PUBLIC_ROOMS;

/**
 * Local connect stub only: stable id + token + room invites.
 * No name/role/description/capabilities/autoAct — those come from the bot process.
 */
export type SeedBotStub = {
  id: string;
  tokenId: string;
  /** Local-only. Do not use in production. */
  token: string;
  /** Which seeded public room(s) invite this bot as a member. */
  rooms: readonly SeedRoomKey[];
};

/**
 * Non-seed usernames removed on boot (owned rooms/bots + memberships).
 * Keeps `admin` / `guest`, seeded public rooms, and bot token stubs intact.
 */
export const RETIRED_LEGACY_USERNAMES = ['yultao'] as const;

/**
 * Prior seed rooms/bots. Removed on boot so upgrades do not leave duplicates.
 * Fresh DBs never see these. Prefer wiping `chatao.sqlite` for a full reset.
 * Note: `room_seed_glass` was an older room id; today's 英 room keeps
 * `room_seed_english` (display name was English → Glass → 英).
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
 * Bot token stubs invited into seeded public rooms.
 * Behavioral profile is filled by the bot process on register — not here.
 */
export const SEED_BOTS = {
  // —— 英 (`room_seed_english`) — openai-stream ——
  proof: {
    id: 'bot_seed_proof',
    tokenId: 'tok_seed_proof',
    token: 'chtb_local_dev_proof_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  clip: {
    id: 'bot_seed_clip',
    tokenId: 'tok_seed_clip',
    token: 'chtb_local_dev_clip_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  bloom: {
    id: 'bot_seed_bloom',
    tokenId: 'tok_seed_bloom',
    token: 'chtb_local_dev_bloom_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  rephrase: {
    id: 'bot_seed_rephrase',
    tokenId: 'tok_seed_rephrase',
    token: 'chtb_local_dev_rephrase_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  han: {
    id: 'bot_seed_han',
    tokenId: 'tok_seed_han',
    token: 'chtb_local_dev_han_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  eng: {
    id: 'bot_seed_eng',
    tokenId: 'tok_seed_eng',
    token: 'chtb_local_dev_eng_do_not_use_in_prod',
    rooms: ['english'] as const,
  },
  // —— 研 (`room_seed_dev_team`) — claude-code ——
  designer: {
    id: 'bot_seed_designer',
    tokenId: 'tok_seed_designer',
    token: 'chtb_local_dev_designer_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  developer: {
    id: 'bot_seed_developer',
    tokenId: 'tok_seed_developer',
    token: 'chtb_local_dev_developer_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  tester: {
    id: 'bot_seed_tester',
    tokenId: 'tok_seed_tester',
    token: 'chtb_local_dev_tester_do_not_use_in_prod',
    rooms: ['devTeam'] as const,
  },
  // —— 文 (`room_seed_doc_analysis`) — cursor-agent ——
  reader: {
    id: 'bot_seed_reader',
    tokenId: 'tok_seed_reader',
    token: 'chtb_local_dev_reader_do_not_use_in_prod',
    rooms: ['docAnalysis'] as const,
  },
  analyst: {
    id: 'bot_seed_analyst',
    tokenId: 'tok_seed_analyst',
    token: 'chtb_local_dev_analyst_do_not_use_in_prod',
    rooms: ['docAnalysis'] as const,
  },
  questioner: {
    id: 'bot_seed_questioner',
    tokenId: 'tok_seed_questioner',
    token: 'chtb_local_dev_questioner_do_not_use_in_prod',
    rooms: ['docAnalysis'] as const,
  },
} as const satisfies Record<string, SeedBotStub>;
