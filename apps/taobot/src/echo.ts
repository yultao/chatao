import {
  MessageTypes,
  type Envelope,
  type MessageNewPayload,
} from '@chatao/protocol';
import { attachRuntime } from './runtime-host.js';
import { buildEchoReply, createEchoRuntime } from './runtimes/echo.js';
import type { TaobotClient } from './client.js';

export { buildEchoReply };

export interface EchoOptions {
  /**
   * Phase 2 smoke convenience: also reply when message text contains `@BotName`
   * (case-insensitive), even without a structured mention.
   * Prefer structured mentions for production / Phase 3+.
   */
  textMentionFallback?: boolean;
  /** Persist BotSession (lastSeen) via HTTP. Default true. */
  persistSessions?: boolean;
}

/**
 * Echo Bot — Phase 4 Echo Runtime attached through the shared runtime host.
 *
 * Receives every public `message.new` in joined rooms. Auto-acts only when
 * `shouldAutoAct` / structured mention says so (plus optional text fallback),
 * respecting self-trigger, in-flight (1/bot/room), collaboration depth, and
 * BotSession lastSeen resume after restart.
 *
 * Publishes thinking/completed on the Runtime Event stream; durable reply via
 * `message.send`. Mentions the sender so a Relay peer can continue.
 */
export function attachEchoBot(client: TaobotClient, options: EchoOptions = {}): void {
  attachRuntime(client, {
    runtime: createEchoRuntime(),
    ...(options.textMentionFallback !== undefined
      ? { textMentionFallback: options.textMentionFallback }
      : {}),
    ...(options.persistSessions !== undefined
      ? { persistSessions: options.persistSessions }
      : {}),
  });
}

/** Type guard helper for tests / smoke. */
export function isMessageNew(
  envelope: Envelope,
): envelope is Envelope<typeof MessageTypes.MessageNew, MessageNewPayload> {
  return envelope.type === MessageTypes.MessageNew;
}
