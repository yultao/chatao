/**
 * OpenAI-compatible chat completions stream + offline mock.
 *
 * Env:
 *   OPENAI_BASE_URL  — OpenAI-compatible API base URL
 *   OPENAI_API_KEY   — API key for that base URL
 *   OPENAI_MODEL     — model name
 *   OPENAI_MOCK=1    — force mock stream (offline; tests set this internally)
 *
 * Missing OPENAI_API_KEY still calls the local default Ollama URL.
 * The OpenAI client sends a placeholder key in that case.
 * A non-local OPENAI_BASE_URL with no key fails instead of mocking.
 */
import OpenAI from 'openai';

/** Default OpenAI-compatible endpoint when OPENAI_BASE_URL is unset. */
export const DEFAULT_OPENAI_BASE_URL = 'http://127.0.0.1:11434/v1';
export const DEFAULT_OPENAI_MODEL = 'qwen3';
/** Sent to the local default endpoint when OPENAI_API_KEY is unset. */
export const LOCAL_OPENAI_PLACEHOLDER_KEY = 'ollama';

export type StreamDelta = {
  /** Incremental token/text chunk (may be empty on control frames). */
  delta: string;
  /** Full text accumulated so far. */
  text: string;
  done: boolean;
};

export type CompletionStreamer = (input: {
  userText: string;
  systemPrompt?: string;
}) => AsyncIterable<StreamDelta>;

export function resolveOpenAiConfig(env: NodeJS.ProcessEnv = process.env): {
  apiKey?: string;
  baseURL: string;
  model: string;
  forceMock: boolean;
} {
  const baseURL = env.OPENAI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL;
  const model = env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const forceMock = env.OPENAI_MOCK === '1' || env.OPENAI_MOCK === 'true';
  const apiKey = env.OPENAI_API_KEY?.trim() || undefined;

  return {
    ...(apiKey ? { apiKey } : {}),
    baseURL,
    model,
    forceMock,
  };
}

function isLocalDefaultOpenAiBaseUrl(baseURL: string): boolean {
  return baseURL.replace(/\/+$/, '') === DEFAULT_OPENAI_BASE_URL;
}

/** Word-ish mock stream for smoke / offline demos. */
export async function* mockCompletionStream(input: {
  userText: string;
}): AsyncIterable<StreamDelta> {
  const reply = `Mock stream reply to: ${input.userText.trim().slice(0, 120) || '(empty)'}`;
  const parts = reply.match(/\S+\s*/g) ?? [reply];
  let text = '';
  for (const part of parts) {
    text += part;
    yield { delta: part, text, done: false };
    await new Promise((r) => setTimeout(r, 25));
  }
  yield { delta: '', text, done: true };
}

export function createOpenAiStreamer(
  env: NodeJS.ProcessEnv = process.env,
): { stream: CompletionStreamer; mode: 'live' | 'mock'; model: string } {
  const cfg = resolveOpenAiConfig(env);
  if (cfg.forceMock) {
    return {
      mode: 'mock',
      model: 'mock',
      stream: async function* ({ userText }) {
        yield* mockCompletionStream({ userText });
      },
    };
  }

  if (!cfg.apiKey && !isLocalDefaultOpenAiBaseUrl(cfg.baseURL)) {
    throw new Error(
      `OPENAI_API_KEY is required for ${cfg.baseURL}. Set OPENAI_MOCK=1 to force the offline mock stream.`,
    );
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey ?? LOCAL_OPENAI_PLACEHOLDER_KEY,
    baseURL: cfg.baseURL,
  });
  const model = cfg.model;

  return {
    mode: 'live',
    model,
    stream: async function* ({ userText, systemPrompt }) {
      const stream = await client.chat.completions.create({
        model,
        stream: true,
        messages: [
          {
            role: 'system',
            content:
              systemPrompt ??
              'You are a helpful bot in a multi-agent chatroom (Chatao). Reply briefly in plain text for a public room message.',
          },
          { role: 'user', content: userText },
        ],
      });

      let text = '';
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content ?? '';
        if (delta) {
          text += delta;
          yield { delta, text, done: false };
        }
      }
      yield { delta: '', text, done: true };
    },
  };
}
