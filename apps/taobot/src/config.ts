/**
 * Taobot runtime config from environment.
 *
 * Required for long-running Echo:
 *   CHATAO_BOT_TOKEN  — bot token from POST /api/bots (shown once)
 *   CHATAO_ROOM_ID    — room to join (re-joined after every reconnect)
 *
 * Optional:
 *   CHATAO_URL / CHATAO_WS_URL
 *   CHATAO_BOT_NAME, CHATAO_BOT_DESCRIPTION, CHATAO_BOT_CAPABILITIES
 *   ECHO_TEXT_MENTION=1 — Phase 2 smoke: also reply when text contains @BotName
 */
export interface TaobotConfig {
  /** HTTP origin, e.g. http://127.0.0.1:8787 */
  httpUrl: string;
  /** WebSocket endpoint, e.g. ws://127.0.0.1:8787/ws */
  wsUrl: string;
  botToken: string;
  botName: string;
  botDescription: string;
  capabilities: string[];
  /** Rooms to join (and re-join after reconnect). */
  roomIds: string[];
  /**
   * Phase 2 smoke convenience: also treat `@BotName` in message text as a mention.
   * Production bots should rely on structured mentions only.
   */
  echoTextMention: boolean;
  /** Initial reconnect delay (ms); doubles up to maxReconnectDelayMs. */
  reconnectDelayMs: number;
  maxReconnectDelayMs: number;
}

function parseRoomIds(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseCapabilities(raw: string | undefined): string[] {
  if (!raw?.trim()) return ['echo'];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): TaobotConfig {
  const httpUrl = (env.CHATAO_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
  const wsUrl =
    env.CHATAO_WS_URL?.replace(/\/$/, '') ??
    `${httpUrl.replace(/^http/, 'ws')}/ws`;

  const botToken = env.CHATAO_BOT_TOKEN?.trim() ?? '';
  if (!botToken) {
    throw new Error('CHATAO_BOT_TOKEN is required');
  }

  return {
    httpUrl,
    wsUrl,
    botToken,
    botName: env.CHATAO_BOT_NAME?.trim() || 'Echo',
    botDescription:
      env.CHATAO_BOT_DESCRIPTION?.trim() ||
      'Phase 2 Echo bot — replies publicly when mentioned',
    capabilities: parseCapabilities(env.CHATAO_BOT_CAPABILITIES),
    roomIds: parseRoomIds(env.CHATAO_ROOM_ID ?? env.CHATAO_ROOM_IDS),
    echoTextMention: env.ECHO_TEXT_MENTION === '1' || env.ECHO_TEXT_MENTION === 'true',
    reconnectDelayMs: Number(env.CHATAO_RECONNECT_DELAY_MS ?? 1_000),
    maxReconnectDelayMs: Number(env.CHATAO_MAX_RECONNECT_DELAY_MS ?? 30_000),
  };
}
