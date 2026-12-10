import { randomUUID } from 'node:crypto';
import { ProtocolLimits, type Envelope, type MessageNewPayload, type RoomMessage } from '@chatao/protocol';
import {
  correlationFor,
  decideAutoAct,
  readCollaborationDepth,
} from './auto-act.js';
import type { TaobotClient } from './client.js';
import type { RuntimeAdapter, RuntimeResult } from './runtimes/types.js';
import { emptySession } from './runtimes/types.js';
import { BotSessionStore, type BotSessionRecord } from './sessions.js';

export interface AttachRuntimeOptions {
  runtime: RuntimeAdapter;
  /** Optional text @Name fallback (Echo smoke). */
  textMentionFallback?: boolean;
  /**
   * When true (default), load/upsert BotSession via HTTP so lastSeen /
   * runtimeSessionId survive taobot restarts.
   */
  persistSessions?: boolean;
  /** Cap runtime.handle duration; on timeout publish event.failed. */
  executionTimeoutMs?: number;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Wire a RuntimeAdapter to TaobotClient:
 * - auto-act gate (mentions / anti-noise)
 * - skip messages at/before lastSeenMessageId (resume after restart)
 * - publish Runtime Events via event.publish (NOT room history)
 * - durable reply via message.send
 * - upsert BotSession
 */
export function attachRuntime(client: TaobotClient, options: AttachRuntimeOptions): void {
  const { runtime } = options;
  const textFallback = options.textMentionFallback ?? client.config.echoTextMention;
  const persist = options.persistSessions !== false;
  const executionTimeoutMs =
    options.executionTimeoutMs ?? ProtocolLimits.executionTimeoutMs;
  const store = new BotSessionStore(client.config.httpUrl, client.config.botToken);

  /** Per-room in-flight — ProtocolLimits.maxInFlightTasksPerBotPerRoom = 1. */
  const inFlight = new Set<string>();
  /** Message ids already handled this process (and seeded from lastSeen). */
  const seenMessageIds = new Set<string>();
  /** Cached sessions by room. */
  const sessions = new Map<string, BotSessionRecord>();

  client.on('roomJoined', (info) => {
    void (async () => {
      const botId = client.getBotId();
      if (!botId) return;

      let session = sessions.get(info.roomId);
      if (!session && persist) {
        try {
          session = (await store.get(info.roomId)) ?? emptySession(botId, info.roomId);
        } catch (err) {
          console.warn(
            `[taobot] session load failed for ${info.roomId}:`,
            err instanceof Error ? err.message : err,
          );
          session = emptySession(botId, info.roomId);
        }
      }
      if (!session) session = emptySession(botId, info.roomId);
      sessions.set(info.roomId, session);

      // History from server is oldest → newest. Mark everything at/before
      // lastSeenMessageId so restart does not re-act on prior mentions.
      // If lastSeen fell out of the history window, mark the whole window
      // (assume watermark is older than the oldest retained message).
      const history = info.history ?? [];
      const lastSeen = session.lastSeenMessageId;
      if (lastSeen) {
        let reached = false;
        for (const msg of history) {
          if (!reached) {
            seenMessageIds.add(msg.id);
            if (msg.id === lastSeen) reached = true;
          }
        }
        if (!reached) {
          seenMessageIds.add(lastSeen);
          for (const msg of history) seenMessageIds.add(msg.id);
        }
      }

      // Catch-up: act on history messages after lastSeen that mention us.
      for (const msg of history) {
        if (seenMessageIds.has(msg.id)) continue;
        await handleMessage(client, {
          runtime,
          store,
          persist,
          textFallback,
          executionTimeoutMs,
          inFlight,
          seenMessageIds,
          sessions,
          envelope: {
            id: randomUUID(),
            type: 'message.new',
            timestamp: msg.createdAt,
            payload: { message: msg },
            roomId: msg.roomId,
            ...(msg.correlationId ? { correlationId: msg.correlationId } : {}),
          },
          payload: { message: msg },
        });
      }
    })();
  });

  client.on('messageNew', async (envelope, payload) => {
    await handleMessage(client, {
      runtime,
      store,
      persist,
      textFallback,
      executionTimeoutMs,
      inFlight,
      seenMessageIds,
      sessions,
      envelope,
      payload,
    });
  });
}

async function handleMessage(
  client: TaobotClient,
  opts: {
    runtime: RuntimeAdapter;
    store: BotSessionStore;
    persist: boolean;
    textFallback: boolean;
    executionTimeoutMs: number;
    inFlight: Set<string>;
    seenMessageIds: Set<string>;
    sessions: Map<string, BotSessionRecord>;
    envelope: Envelope;
    payload: MessageNewPayload;
  },
): Promise<void> {
  const message = opts.payload.message;
  const botId = client.getBotId();
  if (!botId) return;

  // Always advance local seen for live frames we observe after seeding,
  // but only auto-act when the gate says so and we haven't handled it.
  if (opts.seenMessageIds.has(message.id)) {
    return;
  }

  const decision = decideAutoAct({
    botId,
    message,
    collaborationDepth: readCollaborationDepth(opts.payload),
    hasInFlightTaskInRoom: opts.inFlight.has(message.roomId),
    textMentionFallback: opts.textFallback,
    displayName: client.getDisplayName(),
    ...(opts.payload.roomAutoActPolicy
      ? { roomPolicy: opts.payload.roomAutoActPolicy }
      : {}),
    ...(opts.payload.autoActContinuity !== undefined
      ? { autoActContinuity: opts.payload.autoActContinuity }
      : {}),
    ...(opts.payload.autoActContext
      ? { autoActContext: opts.payload.autoActContext }
      : {}),
  });

  if (!decision.act) {
    // Track non-acted live messages as seen so catch-up / restart does not
    // suddenly auto-act on an old human message that never mentioned us…
    // Actually: only mark as seen when we *process* or when it was before lastSeen.
    // Leaving unmentioned messages unmarked lets a later resume still ignore them
    // via lastSeen watermark once we update lastSeen on acted messages only.
    return;
  }

  if (opts.inFlight.has(message.roomId)) return;

  opts.inFlight.add(message.roomId);
  opts.seenMessageIds.add(message.id);

  const correlationId = correlationFor(message, opts.envelope.correlationId);

  try {
    let session =
      opts.sessions.get(message.roomId) ?? emptySession(botId, message.roomId);
    if (opts.persist && !opts.sessions.has(message.roomId)) {
      try {
        session = (await opts.store.get(message.roomId)) ?? session;
      } catch {
        // keep empty
      }
      opts.sessions.set(message.roomId, session);
    }

    let result: RuntimeResult;
    try {
      result = await withTimeout(
        opts.runtime.handle({
          botId,
          botName: client.getDisplayName(),
          message,
          envelope: opts.envelope,
          payload: opts.payload,
          correlationId,
          session,
        }),
        opts.executionTimeoutMs,
        `runtime.${opts.runtime.id}`,
      );
    } catch (err) {
      const summary =
        err instanceof Error ? err.message : 'Runtime execution failed';
      const timedOut = /timed out/i.test(summary);
      console.error(`[taobot] runtime failure:`, summary);
      try {
        client.publishEvent({
          roomId: message.roomId,
          kind: 'failed',
          summary: timedOut ? `execution_timeout: ${summary}` : summary,
          data: {
            code: timedOut ? 'execution_timeout' : 'send_failed',
          },
          taskId: correlationId,
          correlationId,
        });
      } catch (publishErr) {
        console.error(
          `[taobot] failed to publish failure event:`,
          publishErr instanceof Error ? publishErr.message : publishErr,
        );
      }
      return;
    }

    // Runtime Event stream first (thinking / tools / status) — not chat history.
    for (const event of result.events ?? []) {
      client.publishEvent({
        roomId: message.roomId,
        kind: event.kind,
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.data !== undefined ? { data: event.data } : {}),
        taskId: correlationId,
        correlationId,
      });
    }

    if (result.reply) {
      try {
        client.sendMessage({
          roomId: message.roomId,
          text: result.reply.text,
          replyToMessageId: message.id,
          clientMessageId: randomUUID(),
          correlationId,
          ...(result.reply.mentions ? { mentions: result.reply.mentions } : {}),
        });
      } catch (err) {
        const summary = err instanceof Error ? err.message : 'message.send failed';
        console.error(`[taobot] send failure:`, summary);
        client.publishEvent({
          roomId: message.roomId,
          kind: 'failed',
          summary,
          data: { code: 'send_failed' },
          taskId: correlationId,
          correlationId,
        });
      }
    }

    const patch = {
      ...(result.sessionPatch ?? {}),
      lastSeenMessageId:
        result.sessionPatch?.lastSeenMessageId !== undefined
          ? result.sessionPatch.lastSeenMessageId
          : message.id,
    };

    if (opts.persist) {
      try {
        const updated = await opts.store.upsert(message.roomId, patch);
        opts.sessions.set(message.roomId, updated);
      } catch (err) {
        console.error(
          `[taobot] failed to persist BotSession for ${message.roomId}:`,
          err instanceof Error ? err.message : err,
        );
        opts.sessions.set(message.roomId, {
          ...session,
          ...compactPatch(patch),
          updatedAt: new Date().toISOString(),
        });
      }
    } else {
      opts.sessions.set(message.roomId, {
        ...session,
        ...compactPatch(patch),
        updatedAt: new Date().toISOString(),
      });
    }
  } finally {
    opts.inFlight.delete(message.roomId);
  }
}

function compactPatch(patch: {
  lastSeenMessageId?: string | null;
  threadId?: string | null;
  runtimeSessionId?: string | null;
}): Partial<BotSessionRecord> {
  const out: Partial<BotSessionRecord> = {};
  if (typeof patch.lastSeenMessageId === 'string') {
    out.lastSeenMessageId = patch.lastSeenMessageId;
  }
  if (typeof patch.threadId === 'string') out.threadId = patch.threadId;
  if (typeof patch.runtimeSessionId === 'string') {
    out.runtimeSessionId = patch.runtimeSessionId;
  }
  return out;
}

/** @internal exported for smoke helpers */
export function __testOnly_isSeen(seen: Set<string>, message: RoomMessage): boolean {
  return seen.has(message.id);
}
