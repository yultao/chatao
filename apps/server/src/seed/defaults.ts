/**
 * Local-dev seed defaults.
 *
 * Deterministic bot tokens are intentionally fixed so README / copy-paste
 * env blocks work without UI provisioning. **Never use these in production** —
 * set `CHATAO_SEED=0` on hosted deployments and mint real tokens via the API/UI.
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
  inbox: {
    id: 'room_seed_inbox',
    name: 'Inbox',
    visibility: 'public' as const,
  },
  dev: {
    id: 'room_seed_dev',
    name: 'Dev Team',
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

  // —— Inbox Analysis (`room_seed_inbox`) ——
  inboxIntake: {
    id: 'bot_seed_inbox_intake',
    tokenId: 'tok_seed_inbox_intake',
    name: 'inbox-intake',
    description: 'Intake: classify intent, tone, deadlines, and asks from inbound messages',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_inbox_intake_do_not_use_in_prod',
    role: 'intake',
    rooms: ['inbox'] as const,
  },
  inboxTranslator: {
    id: 'bot_seed_inbox_translator',
    tokenId: 'tok_seed_inbox_translator',
    name: 'inbox-translator',
    description:
      'Translator: Chinese translation; keep proper nouns and key lines intact',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_inbox_translator_do_not_use_in_prod',
    role: 'translator',
    rooms: ['inbox'] as const,
  },
  inboxReply: {
    id: 'bot_seed_inbox_reply',
    tokenId: 'tok_seed_inbox_reply',
    name: 'inbox-reply',
    description: 'Reply: draft reply suggestions (formal + short)',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_inbox_reply_do_not_use_in_prod',
    role: 'reply',
    rooms: ['inbox'] as const,
  },
  inboxRisk: {
    id: 'bot_seed_inbox_risk',
    tokenId: 'tok_seed_inbox_risk',
    name: 'inbox-risk',
    description: 'Risk: flag sensitive commitments and legal/business concerns',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_inbox_risk_do_not_use_in_prod',
    role: 'risk',
    rooms: ['inbox'] as const,
  },

  // —— Dev Team (`room_seed_dev`) ——
  devArchitect: {
    id: 'bot_seed_dev_architect',
    tokenId: 'tok_seed_dev_architect',
    name: 'dev-architect',
    description: 'Architecture: boundaries, system design, and trade-offs',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_dev_architect_do_not_use_in_prod',
    role: 'architect',
    rooms: ['dev'] as const,
  },
  devImplementer: {
    id: 'bot_seed_dev_implementer',
    tokenId: 'tok_seed_dev_implementer',
    name: 'dev-implementer',
    description: 'Implementer: write and land code changes',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_dev_implementer_do_not_use_in_prod',
    role: 'implementer',
    rooms: ['dev'] as const,
  },
  devReviewer: {
    id: 'bot_seed_dev_reviewer',
    tokenId: 'tok_seed_dev_reviewer',
    name: 'dev-reviewer',
    description: 'Reviewer: quality and security review',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_dev_reviewer_do_not_use_in_prod',
    role: 'reviewer',
    rooms: ['dev'] as const,
  },
  devTester: {
    id: 'bot_seed_dev_tester',
    tokenId: 'tok_seed_dev_tester',
    name: 'dev-tester',
    description: 'Tester: acceptance and regression checks',
    capabilities: ['claude-code', 'cli'] as string[],
    token: 'chtb_local_dev_dev_tester_do_not_use_in_prod',
    role: 'tester',
    rooms: ['dev'] as const,
  },
} as const satisfies Record<string, SeedBotSpec>;
