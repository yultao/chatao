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

/** Stable public lobby — everyone can join; private rooms are typed for later. */
export const SEED_PUBLIC_ROOM = {
  id: 'room_seed_public_lobby',
  name: 'Lobby',
  visibility: 'public' as const,
} as const;

export const SEED_BOTS = {
  echo: {
    id: 'bot_seed_taobot_echo',
    tokenId: 'tok_seed_taobot_echo',
    name: 'taobot-echo',
    description: 'Local-dev Echo bot (protocol test)',
    capabilities: ['echo'] as string[],
    /** Local-only. Do not use in production. */
    token: 'chtb_local_dev_echo_do_not_use_in_prod',
    role: 'echo' as const,
  },
  claude: {
    id: 'bot_seed_taobot_claude_1',
    tokenId: 'tok_seed_taobot_claude_1',
    name: 'taobot-claude-1',
    description: 'Local-dev Claude Code CLI bot',
    capabilities: ['claude'] as string[],
    token: 'chtb_local_dev_claude_do_not_use_in_prod',
    role: 'claude' as const,
  },
  cursor: {
    id: 'bot_seed_taobot_cursor_1',
    tokenId: 'tok_seed_taobot_cursor_1',
    name: 'taobot-cursor-1',
    description: 'Local-dev Cursor Agent CLI bot',
    capabilities: ['cursor'] as string[],
    token: 'chtb_local_dev_cursor_do_not_use_in_prod',
    role: 'cursor' as const,
  },
} as const;
