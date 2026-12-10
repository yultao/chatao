/**
 * Local-dev seed defaults.
 *
 * Deterministic bot tokens are intentionally fixed so README / copy-paste
 * env blocks work without UI provisioning. **Never use these in production** —
 * set `CHATAO_SEED=0` on hosted deployments and mint real tokens via the API/UI.
 *
 * Codenames are intentionally mild (Signal Desk / Forge / Red Ink). Wipe the
 * local SQLite DB (or delete retired seed rows) after upgrading from the older
 * inbox-* / dev-* catalog — seed upserts by the new stable ids only.
 */

export const LOCAL_DEV_PASSWORD = '1234';

export const SEED_USERS = {
  admin: {
    id: 'user_seed_admin',
    username: 'admin',
    displayName: 'Admin',
    password: LOCAL_DEV_PASSWORD,
  },
  guest: {
    id: 'user_seed_guest',
    username: 'guest',
    displayName: 'Guest',
    password: LOCAL_DEV_PASSWORD,
  },
} as const;

/** Stable public rooms — everyone can join; private rooms are typed for later. */
export const SEED_PUBLIC_ROOMS = {
  lobby: {
    id: 'room_seed_public_lobby',
    name: 'Lobby',
    visibility: 'public' as const,
  },
  signal: {
    id: 'room_seed_signal',
    name: 'Signal Desk',
    visibility: 'public' as const,
  },
  forge: {
    id: 'room_seed_forge',
    name: 'Forge',
    visibility: 'public' as const,
  },
  redink: {
    id: 'room_seed_redink',
    name: 'Red Ink',
    visibility: 'public' as const,
  },
} as const;

/** @deprecated Prefer `SEED_PUBLIC_ROOMS.lobby` — kept for call-site compatibility. */
export const SEED_PUBLIC_ROOM = SEED_PUBLIC_ROOMS.lobby;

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
 * Prior inbox-* / Dev Team seed catalog. Removed on boot so renamed ids do not
 * leave duplicate rooms/bots in an upgraded local DB. Fresh DBs never see these.
 */
export const RETIRED_SEED_ROOM_IDS = [
  'room_seed_inbox',
  'room_seed_dev',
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
] as const;

export const SEED_BOTS = {
  echo: {
    id: 'bot_seed_taobot_echo',
    tokenId: 'tok_seed_taobot_echo',
    name: 'taobot-echo',
    description: 'Local-dev Echo bot (protocol test)',
    capabilities: ['echo'] as string[],
    token: 'chtb_local_dev_echo_do_not_use_in_prod',
    role: 'echo',
    rooms: ['lobby'] as const,
  },
  claude: {
    id: 'bot_seed_taobot_claude_1',
    tokenId: 'tok_seed_taobot_claude_1',
    name: 'taobot-claude-1',
    description: 'Local-dev Claude Code CLI bot',
    capabilities: ['claude'] as string[],
    token: 'chtb_local_dev_claude_do_not_use_in_prod',
    role: 'claude',
    rooms: ['lobby'] as const,
  },
  cursor: {
    id: 'bot_seed_taobot_cursor_1',
    tokenId: 'tok_seed_taobot_cursor_1',
    name: 'taobot-cursor-1',
    description: 'Local-dev Cursor Agent CLI bot',
    capabilities: ['cursor'] as string[],
    token: 'chtb_local_dev_cursor_do_not_use_in_prod',
    role: 'cursor',
    rooms: ['lobby'] as const,
  },

  // —— Signal Desk (`room_seed_signal`) — inbound analysis ——
  scout: {
    id: 'bot_seed_scout',
    tokenId: 'tok_seed_scout',
    name: 'Scout',
    description: 'Intake: classify intent, tone, deadlines, and asks from inbound messages',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_scout_do_not_use_in_prod',
    role: 'intake',
    rooms: ['signal'] as const,
  },
  polyglot: {
    id: 'bot_seed_polyglot',
    tokenId: 'tok_seed_polyglot',
    name: 'Polyglot',
    description:
      'Translate-CN: Chinese translation; keep proper nouns and key lines intact',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_polyglot_do_not_use_in_prod',
    role: 'translator',
    rooms: ['signal'] as const,
  },
  quill: {
    id: 'bot_seed_quill',
    tokenId: 'tok_seed_quill',
    name: 'Quill',
    description: 'Reply drafts: draft reply suggestions (formal + short)',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_quill_do_not_use_in_prod',
    role: 'reply',
    rooms: ['signal'] as const,
  },
  sentinel: {
    id: 'bot_seed_sentinel',
    tokenId: 'tok_seed_sentinel',
    name: 'Sentinel',
    description: 'Risk: flag sensitive commitments and legal/business concerns',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_sentinel_do_not_use_in_prod',
    role: 'risk',
    rooms: ['signal'] as const,
  },

  // —— Forge (`room_seed_forge`) — build / ship ——
  compass: {
    id: 'bot_seed_compass',
    tokenId: 'tok_seed_compass',
    name: 'Compass',
    description: 'Architect: boundaries, system design, and trade-offs',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_compass_do_not_use_in_prod',
    role: 'architect',
    rooms: ['forge'] as const,
  },
  anvil: {
    id: 'bot_seed_anvil',
    tokenId: 'tok_seed_anvil',
    name: 'Anvil',
    description: 'Implement: write and land code changes',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_anvil_do_not_use_in_prod',
    role: 'implementer',
    rooms: ['forge'] as const,
  },
  lens: {
    id: 'bot_seed_lens',
    tokenId: 'tok_seed_lens',
    name: 'Lens',
    description: 'Review: quality and security review',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_lens_do_not_use_in_prod',
    role: 'reviewer',
    rooms: ['forge'] as const,
  },
  probe: {
    id: 'bot_seed_probe',
    tokenId: 'tok_seed_probe',
    name: 'Probe',
    description: 'Test: acceptance and regression checks',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_probe_do_not_use_in_prod',
    role: 'tester',
    rooms: ['forge'] as const,
  },

  // —— Red Ink (`room_seed_redink`) — document critique ——
  atlas: {
    id: 'bot_seed_atlas',
    tokenId: 'tok_seed_atlas',
    name: 'Atlas',
    description: 'Reader: summarize structure and claims',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_atlas_do_not_use_in_prod',
    role: 'reader',
    rooms: ['redink'] as const,
  },
  needle: {
    id: 'bot_seed_needle',
    tokenId: 'tok_seed_needle',
    name: 'Needle',
    description: 'Critic: challenge weak arguments and gaps',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_needle_do_not_use_in_prod',
    role: 'critic',
    rooms: ['redink'] as const,
  },
  interrogator: {
    id: 'bot_seed_interrogator',
    tokenId: 'tok_seed_interrogator',
    name: 'Interrogator',
    description: 'Questioner: pose clarifying / stress-test questions',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_interrogator_do_not_use_in_prod',
    role: 'questioner',
    rooms: ['redink'] as const,
  },
  verifier: {
    id: 'bot_seed_verifier',
    tokenId: 'tok_seed_verifier',
    name: 'Verifier',
    description: 'Fact-check: verify citations and factual claims',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_verifier_do_not_use_in_prod',
    role: 'factcheck',
    rooms: ['redink'] as const,
  },
} as const satisfies Record<string, SeedBotSpec>;
