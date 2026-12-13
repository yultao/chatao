/**
 * OpenAI-compatible chat completions stream + offline mock.
 *
 * Defaults target local Ollama’s OpenAI API. Env always wins.
 *
 * Env (never invent secret values beyond the Ollama placeholder):
 *   OPENAI_API_KEY   — optional; when unset and base is default Ollama, uses `ollama`
 *   OPENAI_BASE_URL  — optional (default http://127.0.0.1:11434/v1)
 *   OPENAI_MODEL     — optional (default qwen3)
 *   OPENAI_MOCK=1    — force mock stream (offline) even with a key / Ollama defaults
 */
import OpenAI from 'openai';

/** Standard Ollama OpenAI-compatible endpoint. */
export const DEFAULT_OPENAI_BASE_URL = 'http://127.0.0.1:11434/v1';
export const DEFAULT_OPENAI_MODEL = 'qwen3';
/** Ollama accepts any/empty key; SDK clients still want a non-empty string. */
export const OLLAMA_PLACEHOLDER_API_KEY = 'ollama';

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
  usingOllamaDefault: boolean;
} {
  const baseURL = env.OPENAI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL;
  const model = env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const forceMock = env.OPENAI_MOCK === '1' || env.OPENAI_MOCK === 'true';
  const usingOllamaDefault = baseURL === DEFAULT_OPENAI_BASE_URL;

  let apiKey = env.OPENAI_API_KEY?.trim() || undefined;
  if (!apiKey && usingOllamaDefault) {
    apiKey = OLLAMA_PLACEHOLDER_API_KEY;
  }

  return {
    ...(apiKey ? { apiKey } : {}),
    baseURL,
    model,
    forceMock,
    usingOllamaDefault,
  };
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
  if (cfg.forceMock || !cfg.apiKey) {
    return {
      mode: 'mock',
      model: 'mock',
      stream: async function* ({ userText }) {
        yield* mockCompletionStream({ userText });
      },
    };
  }

  const client = new OpenAI({
    apiKey: cfg.apiKey,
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
