/**
 * Taobot runtime config from environment.
 *
 * Required for long-running bots:
 *   CHATAO_BOT_TOKEN  — bot token from POST /api/bots (shown once)
 *
 * Optional:
 *   CHATAO_ROOM_ID    — also join/ensure this room (memberships auto-joined via GET /api/bots/me/rooms)
 *   CHATAO_URL / CHATAO_WS_URL
 *   CHATAO_BOT_NAME, CHATAO_BOT_DESCRIPTION, CHATAO_BOT_CAPABILITIES
 *   CHATAO_BOT_ROLE=echo|relay|agentao|claude — handler + discovery `role` (default echo)
 *   CHATAO_BOT_AUTO_ACT — mention|always (bot profile). A room autoActPolicy can override it.
 *   CHATAO_PEER_BOT_ID / CHATAO_PEER_BOT_NAME — Relay → Echo peer
 *   ECHO_TEXT_MENTION=1 — Phase 2 smoke: also reply when text contains @BotName
 *
 * Runtime credentials (never invent values):
 *   AGENTAO_API_KEY / AGENTAO_API_BASE_URL / AGENTAO_AGENT_ID
 *   CLAUDE_CODE_BIN / CLAUDE_CODE_ARGS / ANTHROPIC_API_KEY
 */
import type { AutoActMode, BotRuntimeIdentity } from '@chatao/protocol';
import { resolveBotAutoActFromEnv } from '@chatao/protocol';
import type { RuntimeId } from './runtimes/types.js';

export type TaobotRole = 'echo' | 'relay' | 'agentao' | 'claude';

export interface TaobotConfig {
  /** HTTP origin, e.g. http://127.0.0.1:8787 */
  httpUrl: string;
  /** WebSocket endpoint, e.g. ws://127.0.0.1:8787/ws */
  wsUrl: string;
  botToken: string;
  botName: string;
  /**
   * Discovery duty label announced on bot.register (`ActorRef.role`).
   * Same as handler `role` (`CHATAO_BOT_ROLE`) — one source.
   */
  botDuty: string;
  botDescription: string;
  capabilities: string[];
  /** Bot auto-act preference announced on register (`ActorRef.autoAct`). */
  autoAct: AutoActMode;
  /** Safe runtime identity announced on bot.register. */
  runtime: BotRuntimeIdentity;
  /**
   * Extra rooms from CHATAO_ROOM_ID (optional). Durable invite memberships are
   * discovered after connect via GET /api/bots/me/rooms and also re-joined.
   */
  roomIds: string[];
  /** Which bot handler to attach at process start. */
  role: TaobotRole;
  /** Peer bot id for Relay → Echo collaboration. */
  peerBotId?: string;
  /** Peer display name used to discover Echo in room members. */
  peerBotName: string;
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

function parseRole(raw: string | undefined): TaobotRole {
  const v = (raw ?? 'echo').trim().toLowerCase();
  if (v === 'relay') return 'relay';
  if (v === 'agentao') return 'agentao';
  if (v === 'claude' || v === 'claude-code' || v === 'claudecode') return 'claude';
  return 'echo';
}

/** Map taobot role → RuntimeAdapter id (Relay is not a RuntimeAdapter). */
export function roleToRuntimeId(role: TaobotRole): RuntimeId | null {
  switch (role) {
    case 'echo':
      return 'echo';
    case 'agentao':
      return 'agentao';
    case 'claude':
      return 'claude-code';
    case 'relay':
      return null;
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

/** Safe runtime identity for bot.register (no secrets / paths). */
export function roleToRuntimeIdentity(role: TaobotRole): BotRuntimeIdentity {
  const runtimeId = roleToRuntimeId(role);
  return {
    implementation: runtimeId ?? 'relay',
  };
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

  const role = parseRole(env.CHATAO_BOT_ROLE);
  const defaultName =
    role === 'relay'
      ? 'Relay'
      : role === 'agentao'
        ? 'Agentao'
        : role === 'claude'
          ? 'Claude'
          : 'Echo';
  const defaultDescription =
    role === 'relay'
      ? 'Phase 3 Relay bot — Claude-stub; @mentions Echo then continues when re-mentioned'
      : role === 'agentao'
        ? 'Phase 4 Agentao runtime adapter (live when AGENTAO_API_KEY is set)'
        : role === 'claude'
          ? 'Phase 4 Claude Code runtime adapter (live when `claude` CLI is available)'
          : 'Phase 4 Echo runtime — protocol test; persists BotSession lastSeen';

  const peerBotId = env.CHATAO_PEER_BOT_ID?.trim() || undefined;
  const defaultCaps =
    role === 'relay'
      ? 'relay'
      : role === 'agentao'
        ? 'agentao'
        : role === 'claude'
          ? 'claude'
          : 'echo';

  return {
    httpUrl,
    wsUrl,
    botToken,
    botName: env.CHATAO_BOT_NAME?.trim() || defaultName,
    botDuty: role,
    botDescription: env.CHATAO_BOT_DESCRIPTION?.trim() || defaultDescription,
    capabilities: parseCapabilities(env.CHATAO_BOT_CAPABILITIES ?? defaultCaps),
    autoAct: resolveBotAutoActFromEnv(env),
    runtime: roleToRuntimeIdentity(role),
    roomIds: parseRoomIds(env.CHATAO_ROOM_ID),
    role,
    ...(peerBotId ? { peerBotId } : {}),
    peerBotName: env.CHATAO_PEER_BOT_NAME?.trim() || 'Echo',
    echoTextMention: env.ECHO_TEXT_MENTION === '1' || env.ECHO_TEXT_MENTION === 'true',
    reconnectDelayMs: Number(env.CHATAO_RECONNECT_DELAY_MS ?? 1_000),
    maxReconnectDelayMs: Number(env.CHATAO_MAX_RECONNECT_DELAY_MS ?? 30_000),
  };
}
