import type { RuntimeAdapter, RuntimeContext, RuntimeResult } from './types.js';

/**
 * Agentao Runtime adapter.
 *
 * Live path requires Agentao API credentials in the environment. This repo does
 * not invent or hard-code secret values. When credentials are absent the
 * adapter stays a scaffolded stub with clear TODOs.
 *
 * Expected env (never commit values):
 *   AGENTAO_API_KEY       — API key / bearer token
 *   AGENTAO_API_BASE_URL  — optional override (default documented below)
 *   AGENTAO_AGENT_ID      — optional agent / deployment id
 */
export interface AgentaoRuntimeOptions {
  apiKey?: string;
  apiBaseUrl?: string;
  agentId?: string;
}

const DEFAULT_BASE = 'https://api.agentao.example'; // TODO: replace with real Agentao base when known

export function resolveAgentaoOptions(
  env: NodeJS.ProcessEnv = process.env,
): AgentaoRuntimeOptions {
  return {
    ...(env.AGENTAO_API_KEY?.trim() ? { apiKey: env.AGENTAO_API_KEY.trim() } : {}),
    ...(env.AGENTAO_API_BASE_URL?.trim()
      ? { apiBaseUrl: env.AGENTAO_API_BASE_URL.trim() }
      : { apiBaseUrl: DEFAULT_BASE }),
    ...(env.AGENTAO_AGENT_ID?.trim() ? { agentId: env.AGENTAO_AGENT_ID.trim() } : {}),
  };
}

export function createAgentaoRuntime(
  options: AgentaoRuntimeOptions = resolveAgentaoOptions(),
): RuntimeAdapter {
  const available = Boolean(options.apiKey);

  return {
    id: 'agentao',
    displayName: 'Agentao',
    available,
    ...(!available
      ? {
          unavailableReason:
            'AGENTAO_API_KEY not set — Agentao adapter is scaffolded stub only',
        }
      : {}),

    async handle(ctx: RuntimeContext): Promise<RuntimeResult> {
      if (!available) {
        return {
          events: [
            {
              kind: 'status',
              summary: 'Agentao unavailable (missing AGENTAO_API_KEY)',
            },
            {
              kind: 'failed',
              summary: 'Agentao stub — no live API call',
              data: {
                todo: 'Wire Agentao HTTP client when credentials are provisioned',
                requiredEnv: ['AGENTAO_API_KEY', 'AGENTAO_API_BASE_URL?', 'AGENTAO_AGENT_ID?'],
              },
            },
          ],
          reply: {
            text: `${ctx.botName}: Agentao runtime is stubbed — set AGENTAO_API_KEY to enable live calls.`,
          },
          sessionPatch: {
            lastSeenMessageId: ctx.message.id,
          },
        };
      }

      // TODO(agentao): Replace stub with real Agentao HTTP/SSE client.
      // Suggested flow when credentials are present:
      //   1. event.publish thinking
      //   2. POST ${apiBaseUrl}/… with Authorization: Bearer ${apiKey}
      //      resume via session.runtimeSessionId / threadId when Agentao supports it
      //   3. stream tool_call / tool_result as event.publish (NOT message.send)
      //   4. message.send final public reply
      //   5. upsert BotSession { runtimeSessionId, lastSeenMessageId }
      const base = options.apiBaseUrl ?? DEFAULT_BASE;
      return {
        events: [
          {
            kind: 'thinking',
            summary: 'Agentao credentials present — live client not yet implemented',
            data: {
              apiBaseUrl: base,
              agentId: options.agentId ?? null,
              todo: 'Implement Agentao HTTP client',
            },
          },
          {
            kind: 'failed',
            summary: 'Agentao live client TODO',
          },
        ],
        reply: {
          text: `${ctx.botName}: AGENTAO_API_KEY is set but the live Agentao client is still TODO — see apps/taobot/src/runtimes/agentao.ts.`,
        },
        sessionPatch: {
          lastSeenMessageId: ctx.message.id,
          // runtimeSessionId would be set from Agentao's session once wired.
        },
      };
    },
  };
}
